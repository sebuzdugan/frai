"""
pty-width.py: runs commands in a pseudo-terminal of a given width, as a person's terminal would
(COLUMNS, LINES, FORCE_COLOR and NO_COLOR unset), and reports the display width of every line.

Input on stdin, JSON: {"jobs": [{"id", "cols", "cwd", "argv", "env"?}], "parallel"?: 8}
Output on stdout, JSON: [{"id", "cols", "code", "lines": [[width, text], ...]}]
Width counts East Asian Wide and Fullwidth characters as 2 columns and combining marks as 0,
after removing colour and other escape sequences. Only the Python standard library is used.
"""
import fcntl, json, os, pty, re, select, struct, subprocess, sys, termios, unicodedata
from concurrent.futures import ThreadPoolExecutor

ESC = re.compile(r'\x1b\[[0-9;?]*[A-Za-z]|\x1b\][^\x07]*\x07')


def width(s):
    n = 0
    for ch in s:
        if unicodedata.combining(ch) or unicodedata.category(ch) in ('Mn', 'Me', 'Cf'):
            continue
        n += 2 if unicodedata.east_asian_width(ch) in ('W', 'F') else 1
    return n


def run(job):
    m, s = pty.openpty()
    fcntl.ioctl(s, termios.TIOCSWINSZ, struct.pack('HHHH', 50, job['cols'], 0, 0))
    env = {k: v for k, v in os.environ.items() if k not in ('COLUMNS', 'LINES', 'FORCE_COLOR', 'NO_COLOR')}
    env.update(job.get('env') or {})
    env['TERM'] = 'xterm-256color'
    p = subprocess.Popen(job['argv'], cwd=job['cwd'], stdin=s, stdout=s, stderr=s, env=env, close_fds=True, start_new_session=True)
    os.close(s)
    out = b''
    while True:
        try:
            r, _, _ = select.select([m], [], [], 0.2)
        except OSError:
            break
        if r:
            try:
                d = os.read(m, 65536)
            except OSError:
                break
            if not d:
                break
            out += d
        elif p.poll() is not None:
            break
    p.wait()
    os.close(m)
    text = ESC.sub('', out.decode('utf-8', 'replace')).replace('\r\n', '\n').replace('\r', '')
    return {'id': job['id'], 'cols': job['cols'], 'code': p.returncode, 'lines': [[width(l), l] for l in text.split('\n')]}


req = json.load(sys.stdin)
with ThreadPoolExecutor(max_workers=req.get('parallel', 8)) as pool:
    json.dump(list(pool.map(run, req['jobs'])), sys.stdout)
