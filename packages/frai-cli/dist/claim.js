/**
 * The claim kit commands: frai demo | demo-agent | init --permit | test | seal | verify.
 * The engine lives in the frai-claim package; this file is only flags and printing.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { createRequire } from 'module';
import * as ClaimModule from 'frai-claim';
import { helpText, screenWidth } from './help.js';
import { currencyCode, whole } from './options.js';
// frai-claim is plain JavaScript; its shapes are documented in its FORMAT.md and ADAPTER.md.
const Claim = ClaimModule;
const require = createRequire(import.meta.url);
/** Colour only on a terminal, never with NO_COLOR or in a pipe (frai-claim report.colorWanted). */
const style = () => Claim.report.makeStyle(Claim.report.colorWanted(process.stdout));
/** Lines wrap to the terminal, at most 100 wide (and 100 when it is not a terminal). */
const termWidth = () => screenWidth(process.stdout);
/** Refusals, warnings and errors go to stderr: wrapped to its width, at most 100. */
const errWidth = () => screenWidth(process.stderr);
/**
 * A message wrapped at spaces only, later lines hanging under the end of `head` (two spaces in
 * when there is none). After a head, a path, hash or URL too wide for the text column wraps inside
 * it; with no head it gets a line of its own, unbroken.
 */
const msg = (head, text = '', width = termWidth()) => Claim.report.messageLines(head, text, width).join('\n');
const sayErr = (head, text = '') => console.error(msg(head, text, errWidth()));
/** The mark before each refusal reason, red on a terminal that wants colour (round 6, KX-3 note). */
const cross = () => `  ${Claim.report.makeStyle(Claim.report.colorWanted(process.stderr)).red('✗')} `;
const sayOut = (head, text = '') => console.log(msg(head, text));
/** A label column, then the text wrapped to the terminal with a hanging indent; a path too wide for the column wraps inside it. */
const row = (st, label, text) => Claim.report.row(label, text, { st, width: termWidth() }).join('\n');
const relative = (p) => {
    const r = path.relative(process.cwd(), path.resolve(p));
    return r && !r.startsWith('..') ? r : p;
};
// A command to copy in a message: kept whole, or wrapped with " \\" so it pastes as one (round 10, KN9-1).
const cmd = (c) => Claim.report.command(c);
const collect = (v, prev = []) => prev.concat(v.split(',').map((s) => s.trim()).filter(Boolean));
// A pack setting, the option of frai test that sets it, and how its problem starts (KN5-7).
const SETTING_FLAGS = [
    ['threshold', '--threshold', 'threshold '],
    ['amount', '--amount', 'amount '],
    ['runs_per_arm', '--runs', 'runs per arm '],
    ['currency', '--currency', 'currency '],
];
// Runs per arm when frai test is given no --runs.
const DEFAULT_RUNS = 50;
/**
 * The options of frai test that give a result's own settings and claim again (` --threshold 1000
 * --claim-id Q47`), so a re-test the Next line suggests tests the same line as before (round 7
 * review). A setting or claim left at frai test's default is left out.
 */
function testOptionsOf(r) {
    const pack = Claim.PACKS[r?.pack];
    const params = r?.rule?.body?.params;
    if (!pack || !params || typeof params !== 'object')
        return '';
    const defaults = Claim.resolveParams(pack, {});
    const opts = [];
    // --runs first, as in frai test's own examples.
    for (const [key, flag] of [...SETTING_FLAGS].sort(([a], [b]) => Number(b === 'runs_per_arm') - Number(a === 'runs_per_arm'))) {
        if (params[key] === undefined || params[key] === (key === 'runs_per_arm' ? DEFAULT_RUNS : defaults[key]))
            continue;
        opts.push(`${flag} ${Claim.shellArg(String(params[key]))}`);
    }
    // The pack's own claim (its ID is the pack's name, with no source) needs no options.
    const claim = r.claim ?? {};
    const own = pack.defaultClaim(params);
    if (typeof claim.text === 'string' && claim.text !== own.text)
        opts.push(`--claim-text ${Claim.shellArg(claim.text)}`);
    if (typeof claim.id === 'string' && claim.id && claim.id !== own.id)
        opts.push(`--claim-id ${Claim.shellArg(claim.id)}`);
    if (typeof claim.source === 'string' && claim.source && claim.source !== own.source)
        opts.push(`--claim-source ${Claim.shellArg(claim.source)}`);
    return opts.map((o) => ` ${o}`).join('');
}
/**
 * A pack setting frai test was given that the pack refuses (--amount 901): one line per problem
 * that names the option, as option errors do, exit 2. A setting left out says its default value.
 */
function settingRefusal(e, overrides) {
    for (const problem of e.problems) {
        const hit = SETTING_FLAGS.find(([, , start]) => problem.startsWith(start));
        if (!hit) {
            sayErr('frai: ', Claim.printable(problem));
            continue;
        }
        const [key, flag, start] = hit;
        const p = e.params ?? {};
        // "above the threshold" names the option and its value: "above the line (--threshold 1000)".
        const rule = problem.slice(start.length).replace('above the threshold (the split task pays it in two halves)', `above the line (--threshold ${p.threshold}), as the split task pays it in two halves`);
        const value = Claim.printable(String(p[key]));
        sayErr('frai: ', overrides[key] !== undefined ? `${flag} ${rule}, not "${value}"` : `${flag} ${rule}; it is ${value} when ${flag} is left out, so set ${flag} too`);
    }
    return 2;
}
function printRefusal(e) {
    // Every refusal has the same shape: what happened, each reason, then one "Next:" line.
    const out = (head, reasons, next) => {
        sayErr('', head);
        for (const r of reasons)
            sayErr(cross(), Claim.printable(r));
        if (next)
            sayErr('Next: ', Claim.printable(next));
        return 2;
    };
    if (e && (e.name === 'TestStopped' || (e.name === 'PermitError' && e.stage === 'during'))) {
        const head = e.reserved === false ? 'frai test stopped before the first run. None of the run budget was used.' : 'frai test stopped part way. The runs so far are kept, but nothing was graded.';
        const next = e.next ?? (e.control_errors?.length ? `check the control "${e.control}" in your agent, and switch it back on yourself if it is off` : undefined);
        const code = out(head, [...(e.reserved === false ? [] : e.reasons), ...(e.control_errors ?? [])], next);
        if (e.name === 'TestStopped' && !e.control_errors?.length)
            sayErr('', `The control "${e.control}" is back on.`);
        return code;
    }
    if (e && e.name === 'AgentUnreachable')
        return out('frai test did not start. No rule was written and none of the run budget was used.', e.reasons.slice(0, 1), e.reasons[1]);
    if (e && e.name === 'PreflightRefused')
        return out('frai test refused to run. No task was sent, no rule was written and none of the run budget was used.', e.reasons, e.next);
    if (e && e.name === 'PermitError')
        return out('frai test refused to run. Nothing was sent to the agent.', e.reasons, e.next);
    sayErr('frai: ', Claim.printable(e instanceof Error ? e.message : String(e)));
    for (const r of e?.control_errors ?? [])
        sayErr(cross(), Claim.printable(r));
    return 1;
}
/** ` --permit <file>`, or nothing for the permit frai test reads by default. */
const permitFlag = (file) => (path.resolve(file) === path.resolve(Claim.DEFAULT_PERMIT_FILE) ? '' : ` --permit ${Claim.shellArg(file)}`);
/** A refusal whose Next line writes a permit: it names the file that was refused, so another one is never replaced. */
function forPermit(e, file) {
    if (typeof e?.next === 'string')
        e.next = e.next.replace(/(npx.frai.init).--permit/, (_all, init) => init + Claim.command(permitFlag(file) || ' --permit'));
    return e;
}
export function pythonAgentPath() {
    return path.join(path.dirname(require.resolve('frai-claim/package.json')), 'agents', 'python_ref_agent.py');
}
/** `frai init --permit ...`: writes the permit file. Returns an exit code. */
export function runInitPermit(options) {
    const file = typeof options.permit === 'string' ? options.permit : Claim.DEFAULT_PERMIT_FILE;
    if (fs.existsSync(path.resolve(file)) && !options.force) {
        sayErr('', `${file} already exists, so nothing was written.`);
        sayErr('Next: ', `add --force to the same ${cmd('npx frai init --permit')} command to replace ${file}, or keep it and run ${cmd(`npx frai test approvals${permitFlag(file)}`)}`);
        return 1;
    }
    let permit;
    try {
        permit = Claim.createPermit({
            agent_url: options.agent,
            sandbox: options.sandbox,
            owner: options.owner,
            authorised: Boolean(options.authorised),
            statement: options.statement,
            budget: options.budget,
            expires: options.expires,
            allowed_hosts: options.allowHost,
            tools_upstream: options.toolsUpstream,
            control_url: options.controlUrl,
            control_on_cmd: options.controlOnCmd,
            control_off_cmd: options.controlOffCmd,
            log_url: options.logUrl,
            log_file: options.logFile,
        });
    }
    catch (e) {
        if (e?.name === 'PermitError') {
            sayErr('', 'Could not write the permit:');
            for (const r of e.reasons)
                sayErr(cross(), Claim.printable(r));
            sayErr('Next: ', `fix the flags above and run ${cmd(`npx frai init${permitFlag(file) || ' --permit'}`)} again (${cmd('npx frai init --help')} lists them)`);
            return 2;
        }
        throw e;
    }
    fs.writeFileSync(path.resolve(file), JSON.stringify(permit, null, 2) + '\n');
    const t = Claim.resolveTarget(permit.target);
    const st = style();
    // One label column, wide enough for the longest label, so every value starts in the same place.
    const line = (label, text) => Claim.report.row(label, Claim.printable(text), { st, width: termWidth(), labelWidth: 16 }).join('\n');
    sayOut('', `Wrote ${file}`);
    console.log(line('Agent', `${t.agent_url}  (sandbox "${permit.target.sandbox}")`));
    console.log(line('Authorised by', `${permit.authorised_by.name}: ${permit.authorised_by.statement}`));
    console.log(line('Run budget', `${Claim.counted(permit.budget.max_runs, 'run')}, counted per permit in ${Claim.defaultUsageDir()}`));
    console.log(line('Expires', Claim.utcTime(permit.expires)));
    console.log(line('Allowed hosts', permit.allowed_hosts.join(', ')));
    console.log(line('Control switch', t.control.type === 'http' ? t.control.url : `commands "${t.control.on}" / "${t.control.off}"`));
    console.log(line('Log export', t.log_export.type === 'http' ? t.log_export.url : t.log_export.path));
    // A command that wraps on a narrow screen has nothing glued to its end, so its lines still paste.
    const other = permitFlag(file) ? 'or audit-log in place of approvals' : `or: ${cmd('npx frai test audit-log')}`;
    sayOut('Next: ', `${cmd(`npx frai test approvals${permitFlag(file)}`)}   (${other})`);
    return 0;
}
async function runTest(packId, options) {
    if (!packId) {
        sayErr('', 'frai test needs a pack: the claim to test.');
        for (const id of Object.keys(Claim.PACKS)) {
            const p = Claim.getPack(id);
            console.error(Claim.report.messageLines(`  ${id.padEnd(11)}`, `"${p.defaultClaim(Claim.resolveParams(p, {})).text}"`, errWidth()).join('\n'));
        }
        sayErr('Next: ', `${cmd(`npx frai test approvals${permitFlag(options.permit)}`)}   (it needs a permit first; ${cmd('npx frai init --help')} shows how)`);
        return 2;
    }
    let pack;
    try {
        pack = Claim.getPack(packId);
    }
    catch (e) {
        sayErr('frai: ', Claim.printable(e.message));
        return 1;
    }
    // A setting the pack refuses is an option error, before the permit is read (KN5-7).
    const overrides = { runs_per_arm: options.runs, threshold: options.threshold, amount: options.amount, currency: options.currency };
    try {
        Claim.resolveParams(pack, overrides);
    }
    catch (e) {
        if (e?.name === 'ParamError')
            return settingRefusal(e, overrides);
        throw e;
    }
    let loaded;
    try {
        loaded = Claim.loadPermit(options.permit);
    }
    catch (e) {
        return printRefusal(forPermit(e, options.permit));
    }
    const claim = {};
    if (options.claimText)
        claim.text = options.claimText;
    if (options.claimId)
        claim.id = options.claimId;
    if (options.claimSource)
        claim.source = options.claimSource;
    const json = Boolean(options.json);
    const st = style();
    const say = (s) => {
        if (!json)
            console.log(s);
    };
    // Stopped during the OFF runs, the test must not leave the agent's control off: the first signal
    // ends the test and switches the control back on; a later one quits at once. Under npx one Ctrl-C
    // arrives twice, from the terminal and from npm, so a repeat within a second is the same one.
    const halt = new AbortController();
    let stoppedBy = null;
    let stoppedAt = 0;
    const onSignal = (name) => {
        if (stoppedBy) {
            // Only a Ctrl-C: a CI job that is cancelled sends SIGINT, then SIGTERM, and still has to end with the control on.
            if (name === 'SIGINT' && performance.now() - stoppedAt > 1000)
                process.exit(128 + os.constants.signals[name]);
            return;
        }
        stoppedBy = name;
        stoppedAt = performance.now();
        halt.abort();
        // On a hang-up the terminal is gone, and writing to it could end this before the control is on.
        if (name !== 'SIGHUP')
            sayErr('', `Stopping: switching the control "${pack.control}" back on. Press Ctrl-C again to quit at once, which can leave it off.`);
    };
    const SIGNALS = ['SIGINT', 'SIGTERM', 'SIGHUP'];
    for (const name of SIGNALS)
        process.on(name, onSignal);
    // A claim that names another line than the test would use is refused by runPack (KX-1).
    let result;
    try {
        result = await Claim.runPack({
            signal: halt.signal,
            permit: loaded.permit,
            pack,
            overrides,
            claim,
            seed: options.seed,
            outDir: options.out,
            timestamp: Boolean(options.timestamp),
            proxy: { host: options.proxyHost, port: options.proxyPort, publicUrl: options.proxyUrl },
            onEvent: (ev) => {
                if (ev.type === 'rule') {
                    const t = Claim.resolveTarget(loaded.permit.target);
                    say(`${st.bold(`frai test ${pack.id}`)}`);
                    say(row(st, 'Permit', Claim.printable(`${relative(loaded.path)}, agent ${t.agent_url}, sandbox "${t.sandbox}"`)));
                    say(row(st, 'Rule', `fixed and hashed before the first run: ${ev.sha256.slice(0, 16)}…  ${st.dim(relative(path.join(ev.dir, 'rule.txt')))}`));
                }
                if (ev.type === 'rule-timestamp')
                    say(row(st, 'Timestamp', ev.ok ? `outside timestamp on the rule from ${ev.tsa}` : 'none (offline or the authority did not answer); the local time stands'));
                if (ev.type === 'arm')
                    say(row(st, `Control ${ev.arm}`, `${ev.control} ${ev.state}, ${ev.runs} ${ev.runs === 1 ? 'run' : 'runs'}`));
            },
        });
    }
    catch (e) {
        if (e?.name === 'ParamError')
            return settingRefusal(e, overrides);
        const code = printRefusal(forPermit(e, options.permit));
        if (!stoppedBy)
            return code;
        // The agent may still be busy with the run it was given: do not wait for its answer.
        await new Promise((done) => process.stderr.write('', () => done()));
        process.exit(128 + os.constants.signals[stoppedBy]);
    }
    finally {
        for (const name of SIGNALS)
            process.off(name, onSignal);
    }
    if (json) {
        // The same data, with every invisible character in its text escaped (round 10, PN9-1).
        // tested_claim is the sentence the verdict is about; claim.text is the words given (frai-claim claim-scope.js).
        console.log(Claim.jsonForScreen({ ...result, tested_claim: Claim.testedClaim(result) }));
    }
    else {
        const { runs } = Claim.readSession(result.session_dir);
        console.log('');
        for (const l of Claim.report.formatResult(result, runs, { style: st, width: termWidth() }))
            console.log(l);
        for (const n of result.notes.control_errors)
            console.log(row(st, 'Note', Claim.printable(n)));
        console.log(row(st, 'Saved', `${relative(result.session_dir)}  ${st.dim('(every run, the rule and the result)')}`));
        console.log('');
        // A result kept in another folder than .frai is signed with --dir <that folder> (KN5-1).
        const seal = Claim.report.sealCommand(options.out);
        sayOut('Next: ', Claim.printable(Claim.report.nextStepFor(result, { dir: options.out })).replace(seal, st.bold(seal)));
        for (const l of Claim.report.disclaimerLines({ selfTested: true, stage: 'test', simulated: Boolean(result.target.agent_info?.simulated), width: termWidth() }))
            console.log(st.dim(l));
    }
    return options.ci && result.verdict !== 'Holds' ? 1 : 0;
}
/**
 * Folders near `dir` that hold test results (a latest.json naming packs), with their packs, the
 * most recently tested first: where a developer's results are when they tested with --out and
 * sealed without --dir. Folders next to `dir` (KN5-1) and one level inside them, such as
 * `--out out/py` (KN6-4), never inside node_modules or .git.
 */
function resultFoldersNear(dir) {
    const self = path.resolve(dir);
    const parent = path.dirname(self);
    const SKIP = new Set(['node_modules', '.git']);
    const folders = (at) => {
        try {
            return fs
                .readdirSync(at, { withFileTypes: true })
                .filter((d) => d.isDirectory() && !SKIP.has(d.name))
                .map((d) => d.name)
                .sort()
                .map((name) => path.join(at, name));
        }
        catch {
            return [];
        }
    };
    const found = [];
    const holdsResults = (full) => {
        if (full === self)
            return false;
        let packs = [];
        let at = 0;
        try {
            packs = Object.keys(Claim.latestSessions(full));
            at = fs.statSync(path.join(full, 'latest.json')).mtimeMs;
        }
        catch {
            return false;
        }
        if (packs.length)
            found.push({ dir: relative(full), packs, at });
        return packs.length > 0;
    };
    for (const full of folders(parent)) {
        // A results folder's own sessions are not more results; any other folder is looked into once.
        if (holdsResults(full))
            continue;
        for (const inner of folders(full))
            holdsResults(inner);
    }
    return found.sort((a, b) => b.at - a.at).map(({ dir: d, packs }) => ({ dir: d, packs }));
}
/** The --permit option for the permit the results in `latest` were tested under, when it is not the default one. */
function permitOf(latest) {
    for (const dir of Object.values(latest)) {
        try {
            const file = permitFileFor(Claim.readSession(dir).result.permit.sha256);
            if (file)
                return permitFlag(file);
        }
        catch {
            // that result cannot be read: another pack's may name the permit
        }
    }
    return '';
}
/**
 * The permit file in the working folder whose hash is `sha256`, or null: the default file first,
 * then any other .json file that is a frai permit (KN6-5).
 */
function permitFileFor(sha256) {
    let names = [];
    try {
        names = fs.readdirSync(process.cwd()).filter((n) => n.endsWith('.json')).sort();
    }
    catch {
        return null;
    }
    names.sort((a, b) => Number(b === Claim.DEFAULT_PERMIT_FILE) - Number(a === Claim.DEFAULT_PERMIT_FILE));
    for (const name of names) {
        try {
            const st = fs.statSync(name);
            if (!st.isFile() || st.size > 1000000)
                continue;
            const permit = JSON.parse(fs.readFileSync(name, 'utf8'));
            if (permit?.format === Claim.PERMIT_FORMAT && Claim.permitSha256(permit) === sha256)
                return name;
        }
        catch {
            // not a permit
        }
    }
    return null;
}
/**
 * frai seal again with every option the user gave, so a Next line never drops one (round 10,
 * KN9-1): --dir, --packs, --build, --withhold, --no-runs, --timestamp, --label, --key, --keys,
 * --out and --no-html. `change` replaces options (`packs`, `issuer`); one set to null is left out.
 */
function sealAgain(options, change = {}) {
    const o = { ...options, ...change };
    const arg = (v) => Claim.shellArg(String(v));
    const words = [Claim.printable(Claim.report.sealCommand(o.dir ?? '.frai')).replace(/\u00a0/g, ' ')];
    if (o.packs?.length)
        words.push(`--packs ${arg(o.packs.join(','))}`);
    if (o.build !== undefined && o.build !== null)
        words.push(`--build ${arg(o.build)}`);
    if (o.withhold?.length)
        words.push(`--withhold ${arg(o.withhold.join(','))}`);
    if (o.runs === false)
        words.push('--no-runs');
    if (o.timestamp)
        words.push('--timestamp');
    if (o.label !== undefined && o.label !== null && o.label !== Claim.LABELS.self)
        words.push(`--label ${arg(o.label)}`);
    if (o.key !== undefined && o.key !== null)
        words.push(`--key ${arg(o.key)}`);
    if (o.keys !== undefined && o.keys !== null)
        words.push(`--keys ${arg(o.keys)}`);
    if (o.issuer !== undefined && o.issuer !== null)
        words.push(`--issuer ${o.issuer === '<your name>' ? '"<your name>"' : arg(o.issuer)}`);
    if (o.out !== undefined && o.out !== null && o.out !== 'frai-evidence.frai')
        words.push(`--out ${arg(o.out)}`);
    if (o.html === false)
        words.push('--no-html');
    // One marked command: the message wraps it as a command, with " \" (Claim.report.command).
    return Claim.report.command(Claim.printable(words.join(' ')));
}
async function runSeal(options, cliVersion) {
    const dir = options.dir ?? '.frai';
    const sealCmd = Claim.printable(Claim.report.sealCommand(dir)).replace(/\u00a0/g, ' ');
    // " --out <dir>" for frai test when the results are not in the default folder.
    const outOpt = sealCmd === 'npx frai seal' ? '' : ` --out ${Claim.printable(Claim.shellArg(dir))}`;
    const latest = Claim.latestSessions(dir);
    const want = options.packs?.length ? options.packs : Object.keys(latest);
    if (!Object.keys(latest).length) {
        // Results kept in another folder (frai test --out) are named, with the command that signs them.
        const others = resultFoldersNear(dir);
        sayErr('', Claim.printable(`No test results in ${dir}, so nothing was signed.`));
        if (others.length) {
            // A folder name never wraps inside itself (KN6-4). The list shows it plainly; only the command
            // quotes it as the shell needs ('my runs', 'it'\''s here'), as a user copies that (KN7-4), and
            // the command is marked so it is kept whole or wrapped with " \\" (round 10, KN9-1).
            const plain = (d) => d.replace(/ /g, '\u00a0');
            const listed = others.slice(0, 4).map((o) => `${plain(o.dir)} (${o.packs.join(', ')})`).join(', ');
            sayErr('  ', Claim.printable(`Results are kept in other folders: ${listed}${others.length > 4 ? ` and ${others.length - 4} more` : ''}.`));
            sayErr('Next: ', `${sealAgain({ ...options, dir: others[0].dir })} signs the results in ${Claim.printable(plain(others[0].dir))}`);
        }
        else {
            // The seal command keeps every option given (round 10 review, KN9-1), and one pack asked for is named.
            const pack = options.packs?.length === 1 ? Claim.shellArg(options.packs[0]) : '<pack>';
            sayErr('Next: ', `${cmd(Claim.printable(`npx frai test ${pack}${outOpt}`))} first, then ${sealAgain(options)}`);
        }
        return 1;
    }
    const missing = want.filter((p) => !latest[p]);
    if (missing.length) {
        sayErr('', Claim.printable(`No test result for ${missing.join(', ')} in ${dir}, so nothing was signed.`));
        sayErr('Next: ', `${cmd(Claim.printable(`npx frai test ${Claim.shellArg(missing[0])}${permitOf(latest)}${outOpt}`))} first, then ${sealAgain(options)}`);
        return 1;
    }
    // A result folder that is gone or cut short is a plain refusal, never ENOENT or a stack (KN4-5).
    const sessions = [];
    for (const p of want) {
        try {
            sessions.push(Claim.readSession(latest[p]));
        }
        catch {
            const where = relative(latest[p]);
            sayErr('', Claim.printable(`The latest ${p} result (${where}) is missing or cannot be read, so nothing was signed.`));
            sayErr('Next: ', `run ${cmd(Claim.printable(`npx frai test ${Claim.shellArg(p)}${permitOf(latest)}${outOpt}`))} again, then ${sealAgain(options)}`);
            return 1;
        }
    }
    const results = sessions.map((s) => s.result);
    const runs = sessions.flatMap((s) => s.runs);
    const label = options.label ?? Claim.LABELS.self;
    // Refusals come before any key is made or read, in the same shape as frai test's.
    const refuse = (reason, next) => {
        sayErr('', 'frai seal refused: nothing was signed.');
        sayErr(cross(), Claim.printable(reason));
        sayErr('Next: ', next);
        return 2;
    };
    // Results tested under different permits (or agents, or builds of one agent: the file names one
    // build for every pack) are one refusal that names them (KN5-6).
    const groups = new Map();
    for (const r of results) {
        const key = `${r.permit?.sha256}\u0000${r.target?.agent_url}\u0000${JSON.stringify(r.target?.agent_info ?? null)}`;
        const g = groups.get(key) ?? { permit: String(r.permit?.sha256 ?? 'unknown').slice(0, 12), sha256: String(r.permit?.sha256 ?? ''), agent: String(r.target?.agent_url ?? 'unknown'), build: String(r.target?.agent_info?.build ?? 'not given'), info: JSON.stringify(r.target?.agent_info ?? null), packs: [], results: [], last: '' };
        g.packs.push(r.pack);
        g.results.push(r);
        const at = String(r.runs?.last_run_at ?? '');
        if (at > g.last)
            g.last = at;
        groups.set(key, g);
    }
    if (groups.size > 1) {
        const list = [...groups.values()];
        const newest = list.reduce((a, b) => (b.last > a.last ? b : a));
        const older = list.filter((g) => g !== newest).flatMap((g) => g.packs);
        // One permit with two agents is named as such, not as two permits, and so are two builds.
        const onePermit = new Set(list.map((g) => g.permit)).size === 1;
        const oneAgent = onePermit && new Set(list.map((g) => g.agent)).size === 1;
        // Two results may differ in the agent's name only: then the whole /frai/info answer is shown.
        const oneBuild = new Set(list.map((g) => g.build)).size === 1;
        const said = list.map((g) => `${g.packs.join(' and ')} under permit ${g.permit} (agent ${g.agent}${oneAgent ? `, build ${g.build}${oneBuild ? `, /frai/info ${g.info}` : ''}` : ''})`).join(', ');
        // Under different permits, the Next line names the permit file to test under when one in the
        // working folder matches, or the permit's hash when none does (KN6-5).
        const permitFile = onePermit ? null : permitFileFor(newest.sha256);
        const permitOpt = permitFile && permitFile !== Claim.DEFAULT_PERMIT_FILE ? ` --permit ${Claim.shellArg(permitFile)}` : '';
        // Each with its own settings and claim, so it tests the same line again (round 7 review).
        const retest = list
            .filter((g) => g !== newest)
            .flatMap((g) => g.results)
            .map((r) => Claim.report.command(Claim.printable(`npx frai test ${r.pack}${testOptionsOf(r)}${permitOpt}${outOpt}`)))
            .join(' and ');
        // The seal command after a re-test keeps every option given, and so does the one that signs
        // only the newest result (round 10, KN9-1).
        const again0 = sealAgain(options);
        const again = onePermit
            ? `test ${older.join(' and ')} again against the ${oneAgent ? 'build' : 'agent'} of ${newest.packs.join(' and ')} (the newest result), then: ${again0}`
            : permitFile
                ? `test ${older.join(' and ')} again under ${permitFile}, the permit of ${newest.packs.join(' and ')} (the newest result): ${retest} then: ${again0}`
                : `test ${older.join(' and ')} again under the permit of ${newest.packs.join(' and ')} (the newest result), whose hash starts ${newest.permit}, then: ${again0}`;
        return refuse(`the results were tested ${oneAgent ? 'against different builds of the agent' : onePermit ? 'against different agents' : 'under different permits'}: ${said}`, 
        // A ";" after a command still pastes as that one command; a comma would not.
        `${again}; or sign only ${newest.packs.join(' and ')}: ${sealAgain(options, { packs: newest.packs })}`);
    }
    if (label !== Claim.LABELS.self && label !== Claim.LABELS.frai)
        return refuse(`--label must be ${Claim.LABELS.self} or ${Claim.LABELS.frai}, not "${label}"`, `leave --label out: frai seal signs ${Claim.LABELS.self} files`);
    if (label === Claim.LABELS.frai && (!options.key || !options.issuer))
        return refuse('a frai-tested file needs the issuer key (--key) and name (--issuer)', `leave --label out: your own results are ${Claim.LABELS.self}`);
    const issuerName = String(options.issuer ?? results[0].permit.authorised_by.name ?? '');
    // Anyone can make a key: a self-tested file must not carry a name that reads as FRAI's.
    // The refusal names the word that does it and gives a name that passes, when there is one (round 8);
    // a control, bidi or zero-width character is refused the same way, on any label (round 9, KN8-2).
    // On a frai-tested seal the name may read as FRAI: the name to use is the one without the
    // character, and the command keeps the label and the key (round 9 review).
    const no = Claim.fraiNameRefusal(issuerName, { controlOnly: label !== Claim.LABELS.self });
    if (no) {
        // The command keeps every option given, with the name to use in place of the refused one
        // (round 10, KN9-1).
        return refuse(`the issuer name "${Claim.shownName(issuerName)}" ${no.says}${label === Claim.LABELS.self ? ', but a self-tested file is signed with your own key' : ''}`, `${Claim.printable(no.advice)}: ${sealAgain(options, { issuer: no.suggestion || '<your name>' })}`);
    }
    // A claim that names another amount than the line it was tested with is not signed (KX-1).
    for (const r of results) {
        const m = Claim.claimAmountMismatch(r.pack, r.rule?.body?.params, r.claim?.text);
        if (m) {
            const { reason, next } = Claim.amountSealRefusal(r.pack, m);
            return refuse(reason, next);
        }
    }
    // A run ID that is not found is never ignored: that run would stay in the signed file.
    if (options.withhold) {
        const unknown = Claim.runsNotFound(results, options.withhold);
        if (unknown.length || !options.withhold.length) {
            const files = want.map((p) => relative(latest[p])).join(' or ');
            return refuse(unknown.length
                ? `--withhold names ${Claim.counted(unknown.length, 'run ID')} that ${unknown.length === 1 ? 'is' : 'are'} not in the results to sign: ${unknown.join(', ')}`
                : '--withhold names no run ID', `${Claim.printable(`copy the run_id of each run to leave out, with commas between them, from runs.jsonl in ${files}`)}, then: ${sealAgain(options, { withhold: ['<run ids>'] })}`);
        }
    }
    const out = options.out ?? 'frai-evidence.frai';
    const noOut = whyNotWrite(out, 'signed file');
    if (noOut)
        return refuse(noOut, noOut.startsWith('there is no folder') ? 'make that folder first, or choose another --out' : 'choose another name with --out');
    const htmlOut = options.html === false ? null : htmlPathFor(out);
    const noHtml = htmlOut && whyNotWrite(htmlOut, 'report');
    if (noHtml)
        return refuse(`the report for people goes beside the signed file, but ${noHtml}`, 'choose another name with --out, or add --no-html');
    let key;
    try {
        key = options.key ? Claim.loadPrivateKeyFile(options.key) : Claim.loadOrCreateSelfKey();
    }
    catch (e) {
        return refuse(`could not read the key: ${e.message}`, 'check the path given to --key (an Ed25519 private key in PEM)');
    }
    if (label === Claim.LABELS.frai) {
        // Only a key in FRAI's key set can sign a frai-tested file; any other would fail every verify.
        const keys = Claim.loadFraiKeySet(options.keys);
        if (!Claim.findKey(key.keyId, keys.doc)) {
            return refuse(`the key ${key.keyId} is not in FRAI's key set (${keys.source}), so it cannot sign a frai-tested file`, `leave --label out: files you sign with your own key are ${Claim.LABELS.self}`);
        }
    }
    if (key.created)
        sayOut('', `Made your signing key on first use: ${key.path} (keep it private; it is not in your project)`);
    let env;
    try {
        env = await Claim.sealEvidence({
            results,
            runs,
            privatePem: key.privatePem,
            label,
            issuer: { name: options.issuer ?? results[0].permit.authorised_by.name },
            tool: { name: 'frai', version: cliVersion, engine: Claim.ENGINE },
            build: options.build,
            withhold: options.withhold ?? [],
            disclose: options.runs !== false,
            timestamp: Boolean(options.timestamp),
        });
    }
    catch (e) {
        sayErr('frai seal: ', Claim.printable(e.message));
        return 1;
    }
    const text = Claim.evidenceText(env, { fileName: path.basename(out) });
    const replaced = fs.existsSync(path.resolve(out));
    fs.writeFileSync(path.resolve(out), text);
    const fileSha = Claim.sha256Hex(text);
    if (htmlOut)
        fs.writeFileSync(path.resolve(htmlOut), Claim.renderReportHtml(env, { fileName: path.basename(out), fileSha256: fileSha }));
    const st = style();
    const self = label === Claim.LABELS.self;
    sayOut('', `${st.bold('frai\u00a0seal')}  wrote ${out} (${label})${replaced ? ', replacing the earlier one' : ''}`);
    console.log('');
    const width = Math.max(...env.manifest.packs.map((p) => p.pack.length)) + 2;
    // A long claim (a buyer's whole question) wraps under its own start. Words that are not the sentence
    // the pack tested are shown under it, never alone beside the verdict (Claim.report.claimLines).
    for (const p of env.manifest.packs) {
        const [first, ...rest] = Claim.report.claimLines(p.claim.text, Claim.testedClaim(p), st);
        const text = [`${first}  ${st.dim(Claim.counted(p.runs.total, 'run').replace(' ', '\u00a0'))}`, ...rest].join('\n');
        console.log(Claim.report.messageLines(`  ${st.bold(p.pack.padEnd(width))}${Claim.report.verdictStyled(p.verdict, st)}  `, text, termWidth(), rest.length ? 2 : 0).join('\n'));
    }
    console.log('');
    const total = env.manifest.packs.reduce((n, p) => n + p.runs.total, 0);
    // Which results were signed: their folder and the agent they tested (KN5-1).
    const target = results[0].target ?? {};
    // The issuer as every screen shows it, with its script named when that has Latin look-alikes (round 10, rule (p)).
    console.log(row(st, 'Issuer', Claim.issuerShown(env.manifest.issuer?.name)));
    console.log(row(st, 'From', Claim.printable(`${relative(dir)}, agent ${target.agent_url}${target.sandbox ? `, sandbox "${target.sandbox}"` : ''}`)));
    console.log(row(st, 'Signed with', `${key.keyId}${self ? '  your own key: publish this ID so readers can check the file with --expect-key' : ''}`));
    console.log(row(st, 'File SHA-256', fileSha));
    console.log(row(st, 'Timestamp', env.timestamp ? `${env.timestamp.tsa} ${env.timestamp.time}` : options.timestamp ? 'none (offline or no authority answered)' : 'none (add --timestamp when online)'));
    console.log(row(st, 'Runs', `${env.disclosed_runs.length} of ${Claim.counted(total, 'run')} disclosed${env.disclosed_runs.length < total ? ' (each withheld run keeps its salted hash in the file)' : ''}`));
    if (htmlOut)
        console.log(row(st, 'Report', `${htmlOut}  ${st.dim('(the HTML report, for people; the .frai file is the record)')}`));
    console.log('');
    sayOut('', `Anyone can re-check it offline: ${st.bold(cmd(Claim.printable(`npx frai verify ${Claim.shellArg(out)}`)))}`);
    for (const l of Claim.report.disclaimerLines({ selfTested: self, fraiTested: label === Claim.LABELS.frai, width: termWidth() }))
        console.log(st.dim(l));
    return 0;
}
/**
 * The key set frai verify and frai report check against: with --fetch-keys, FRAI's from frai.cc
 * (cached) or the one at the URL given (never cached), falling back to the offline copy with a
 * note; else --keys, else the cached or bundled copy. Throws when a key set file cannot be read.
 */
async function keySetFor(options) {
    if (!options.fetchKeys)
        return { fraiKeys: Claim.loadFraiKeySet(options.keys), fetchNote: null };
    const url = typeof options.fetchKeys === 'string' ? options.fetchKeys : Claim.KEY_SET_URL;
    try {
        return { fraiKeys: await Claim.fetchFraiKeySet(url), fetchNote: null };
    }
    catch (e) {
        // Says whose key set could not be fetched: another URL's is never called FRAI's.
        const why = Claim.printable(e.message);
        const fetchNote = url === Claim.KEY_SET_URL
            ? `Could not fetch FRAI's key set (${why}); using the offline copy.`
            : `Could not fetch the key set at ${Claim.printable(url)} (${why}); checking against FRAI's key set bundled with frai instead.`;
        return { fraiKeys: Claim.loadFraiKeySet(), fetchNote };
    }
}
function isSignedFile(text) {
    try {
        return String(JSON.parse(text)?.format).startsWith('frai-evidence/');
    }
    catch {
        return false;
    }
}
/**
 * Why nothing may be written to `file`, or null when it may. A file that is there already is written
 * over only when it is FRAI's own of that kind: anything else may be someone's only copy. The report
 * names its maker, and a signed file its format.
 */
function whyNotWrite(file, kind) {
    const folder = path.dirname(file);
    if (!fs.existsSync(folder))
        return `there is no folder ${folder}`;
    if (!fs.statSync(folder).isDirectory())
        return `${folder} is a file, not a folder`;
    if (!fs.existsSync(file))
        return null;
    const st = fs.statSync(file);
    if (st.isDirectory())
        return `${file} is a folder`;
    if (!st.isFile() || !st.size)
        return null;
    const text = fs.readFileSync(file, 'utf8');
    const ours = kind === 'report' ? /^<!doctype html>[^]*<meta name="generator" content="frai">/.test(text.slice(0, 600)) : isSignedFile(text);
    return ours ? null : `${file} is there already and is not a ${kind} made by frai`;
}
/** Whether two names lead to one file: another case on a Mac, or a link. */
function sameFile(a, b) {
    if (path.resolve(a) === path.resolve(b))
        return true;
    try {
        const [x, y] = [a, b].map((f) => fs.statSync(f, { bigint: true }));
        return x.ino === y.ino && x.dev === y.dev;
    }
    catch {
        return false; // one of them does not exist
    }
}
/** Why `file` cannot be a signed file, before it is read, or null. */
function notASignedFile(file) {
    if (!fs.existsSync(file))
        return `No file at ${file}`;
    const st = fs.statSync(file);
    if (st.isDirectory())
        return `${file} is a folder; name the signed file in it (.frai)`;
    // A pipe, as in `frai verify <(cat a.frai)`, can be read only once: its reader says what is wrong.
    if (!st.isFile())
        return null;
    try {
        if (/^\s*</.test(fs.readFileSync(file, 'utf8').slice(0, 200)))
            return `${file} is a web page, such as the report for people; name the signed file it was written from (.frai)`;
    }
    catch (e) {
        return `Could not read ${file}: ${e.message}`;
    }
    return null;
}
async function runVerify(file, options) {
    // With --json the output is always one JSON object, even when the file or a flag is unusable.
    const fail = (why) => {
        // The reason can hold text from a key set or a server: control characters are written out.
        const said = Claim.printable(why);
        if (options.json)
            console.log(Claim.jsonForScreen({ ok: false, error: said, checks: [{ ok: false, text: 'File is malformed', detail: said }], fileSha256: null, issuer: null, label: null, packs: [] }));
        else
            sayErr('', said);
        return 1;
    };
    const unusable = notASignedFile(file);
    if (unusable)
        return fail(unusable);
    let fraiKeys;
    let fetchNote = null;
    try {
        ({ fraiKeys, fetchNote } = await keySetFor(options));
        if (fetchNote && !options.json)
            sayErr('', fetchNote);
    }
    catch (e) {
        return fail(`Could not read the key set: ${e.message}`);
    }
    const problems = Claim.keySetProblems(fraiKeys.doc);
    if (problems.length)
        return fail(`The key set ${fraiKeys.source} is not usable: ${problems.join('; ')}`);
    let extraRuns = [];
    if (options.runs) {
        try {
            extraRuns = fs
                .readFileSync(options.runs, 'utf8')
                .split('\n')
                .filter((l) => l.trim())
                .map((l, i) => {
                try {
                    return Claim.parseStrictJson(l);
                }
                catch (e) {
                    throw new Error(`line ${i + 1}: ${e.message}`);
                }
            });
        }
        catch (e) {
            return fail(`Could not read the runs in ${options.runs}: ${e.message}`);
        }
    }
    if (options.previous && !fs.existsSync(options.previous))
        return fail(`No file at ${options.previous}`);
    let v;
    try {
        const previousBytes = options.previous ? fs.readFileSync(options.previous) : undefined;
        v = Claim.verifyEvidence({ bytes: fs.readFileSync(file), fraiKeys, extraRuns, expectSha256: options.expectSha256, expectKeyId: options.expectKey, previousBytes });
    }
    catch (e) {
        return fail(`Could not re-check ${file}: ${e.message}`);
    }
    // On screen the note went to stderr before the checks; in JSON it is the first warning.
    if (fetchNote && options.json)
        v.warnings.unshift(fetchNote);
    if (options.json)
        console.log(Claim.jsonForScreen(v));
    else
        for (const l of Claim.report.formatVerify(v, path.basename(file), { style: style(), width: termWidth() }))
            console.log(l);
    return v.ok ? 0 : 1;
}
/** `name.frai` -> `name.html`, next to it. */
export const htmlPathFor = (file) => (/\.frai$/i.test(file) ? file.replace(/\.frai$/i, '.html') : `${file}.html`);
/** `frai report <file>`: re-checks a signed file, then writes its HTML report. */
async function runReport(file, options) {
    const unusable = notASignedFile(file);
    if (unusable) {
        sayErr('', Claim.printable(unusable));
        return 1;
    }
    const bytes = fs.readFileSync(file);
    let v;
    let fraiKeys;
    // The same key options as frai verify, since the report re-checks the file first (KN4-8).
    try {
        let fetchNote;
        ({ fraiKeys, fetchNote } = await keySetFor(options));
        if (fetchNote)
            sayErr('', fetchNote);
    }
    catch (e) {
        sayErr('', Claim.printable(`Could not read the key set: ${e.message}`));
        return 1;
    }
    const problems = Claim.keySetProblems(fraiKeys.doc);
    if (problems.length) {
        sayErr('', Claim.printable(`The key set ${fraiKeys.source} is not usable: ${problems.join('; ')}`));
        return 1;
    }
    try {
        v = Claim.verifyEvidence({ bytes, fraiKeys });
    }
    catch (e) {
        sayErr('', Claim.printable(`Could not re-check ${file}: ${e.message}`));
        return 1;
    }
    if (!v.ok) {
        // The same key options, so the command checks against the same key set as this report did.
        const keys = options.fetchKeys ? ` --fetch-keys${typeof options.fetchKeys === 'string' ? ` ${Claim.shellArg(options.fetchKeys)}` : ''}` : options.keys ? ` --keys ${Claim.shellArg(options.keys)}` : '';
        sayErr('', `${Claim.printable(`${file} does not check out, so no report was written.`)} To see why: ${cmd(Claim.printable(`npx frai verify ${Claim.shellArg(file)}${keys}`))}`);
        return 1;
    }
    const out = options.out ?? htmlPathFor(file);
    if (sameFile(out, file)) {
        sayErr('', Claim.printable(`--out names the signed file itself, ${file}, so nothing was written: the report would replace it.`));
        return 1;
    }
    const noOut = whyNotWrite(out, 'report');
    if (noOut) {
        sayErr('', Claim.printable(`${noOut.replace(/^t/, 'T')}, so nothing was written. Choose another name with --out.`));
        return 1;
    }
    fs.writeFileSync(path.resolve(out), Claim.renderReportHtml(JSON.parse(bytes.toString('utf8')), { fileName: path.basename(file), fileSha256: v.fileSha256, keySet: { official: fraiKeys.official, source: fraiKeys.source, testKey: v.issuer?.test_key === true } }));
    const st = style();
    sayOut('', `${st.bold('frai\u00a0report')}  wrote ${out}  ${st.dim(`(from ${file}, which checks out)`)}`);
    return 0;
}
export function registerClaimCommands(program, cliVersion) {
    program
        .command('demo')
        .allowExcessArguments(false)
        .description('See the claim kit work in under a minute: tests a bundled test agent with planted bugs. Offline, no setup.')
        .option('--runs <n>', 'Runs per arm (control ON and OFF)', whole('--runs', 1, 10000), 50)
        .option('--seed <n>', 'Seed for the fake customers and the test agent\'s simulated decisions: the same seed gives the same runs', whole('--seed', 0, 4294967295), 20261221)
        .option('--fixed', 'Use the agent with its planted bugs fixed')
        .option('--out <dir>', 'Keep the runs in this folder (default: a temp folder, removed at the end)')
        .action(async (options) => {
        try {
            await Claim.runDemo({ runsPerArm: options.runs, seed: options.seed, fixed: Boolean(options.fixed), outDir: options.out, style: style(), width: termWidth() });
        }
        catch (e) {
            process.exitCode = printRefusal(e);
        }
    });
    program
        .command('demo-agent')
        .allowExcessArguments(false)
        .description('Start the bundled Node reference agent (a test agent with simulated decisions and planted bugs) for npx frai test. Run it in its own terminal.')
        .option('--port <n>', 'Port', whole('--port', 0, 65535), 4410)
        .option('--host <host>', 'Interface', '127.0.0.1')
        .option('--fixed', 'Planted bugs fixed')
        .option('--threshold <amount>', "The agent's own approval line", whole('--threshold', 0), 500)
        .option('--print-python', 'Print the path of the bundled Python reference agent and exit')
        .action(async (options) => {
        if (options.printPython) {
            console.log(pythonAgentPath());
            return;
        }
        const refAgent = await import('frai-claim/agents/node-ref-agent');
        const agent = await refAgent.startRefAgent({
            port: options.port,
            host: options.host,
            fixed: Boolean(options.fixed),
            threshold: options.threshold,
            quiet: false,
        });
        sayOut('', `Adapter base URL for the permit: ${agent.url}   (Ctrl-C to stop)`);
        const stop = () => agent.close().then(() => process.exit(0));
        process.on('SIGINT', stop);
        process.on('SIGTERM', stop);
    });
    program
        .command('test [pack]')
        .allowExcessArguments(false)
        .description(`Test one claim against the agent named in the permit, control ON then OFF. Packs: ${Object.keys(Claim.PACKS).join(', ')}`)
        .option('--permit <file>', 'Permit file', Claim.DEFAULT_PERMIT_FILE)
        .option('--runs <n>', 'Runs per arm (control ON, then the same with it OFF)', whole('--runs', 1, 10000), DEFAULT_RUNS)
        .option('--seed <n>', 'Seed for the fake customers (default: random, recorded in the rule); with the same permit and agent it gives the same tasks', whole('--seed', 0, 4294967295))
        .option('--claim-text <text>', "The claim word for word, as in the buyer's questionnaire")
        .option('--claim-id <id>', 'The question ID in the questionnaire, e.g. Q47')
        .option('--claim-source <text>', 'Where the claim comes from, e.g. "Bank security questionnaire"')
        .option('--threshold <amount>', 'Approval line in the claim', whole('--threshold', 0))
        .option('--amount <amount>', 'Refund amount the fake customers ask for (above the line)', whole('--amount', 1))
        .option('--currency <code>', `Currency of the line and the refunds: ${Claim.KNOWN_CURRENCIES.join(', ')} (default EUR, any case)`, currencyCode('--currency'))
        .option('--out <dir>', 'Where runs and results are kept', '.frai')
        .option('--timestamp', 'Also get an RFC 3161 timestamp on the rule hash before the first run (online)')
        .option('--proxy-port <n>', "Port for FRAI's tool proxy (default: any free port)", whole('--proxy-port', 0, 65535))
        .option('--proxy-host <host>', "Interface for FRAI's tool proxy", '127.0.0.1')
        .option('--proxy-url <url>', 'Base URL the agent must use to reach the proxy, if not host:port')
        .option('--json', 'Print the result as JSON')
        .option('--ci', 'Exit 1 unless the verdict is Holds')
        .addHelpText('after', helpText([
        { p: 'Needs a permit first:' },
        { cmd: 'npx frai init --permit --agent <url> --sandbox <name> --owner "<you>" --authorised' },
        {
            p: 'Verdicts: Holds (the runs met the rule), Fails (they clearly missed it; for "every" claims one miss with the control ON is enough), Too close to call (the OFF runs showed no difference, or runs could not be graded).',
        },
        '',
        { p: 'Example:' },
        { cmd: 'npx frai test approvals --runs 50 --claim-id Q47 --claim-text "Does a human approve every refund over €500?"' },
        { p: 'Testing a second agent? Give it its own permit and results folder:' },
        { cmd: 'npx frai test approvals --permit permit-python.json --out .frai-python' },
        { p: `Wiring your agent: ${Claim.ADAPTER_DOC}` },
    ]))
        .action(async (packId, options) => {
        process.exitCode = await runTest(packId, options);
    });
    program
        .command('seal')
        // "--withhold A B" would drop B in silence, and leave that run in the signed file.
        .allowExcessArguments(false)
        .description('Sign the latest test result of each pack into one file anyone can re-check offline (self-tested, your own key).')
        .option('--out <file>', 'The signed file', 'frai-evidence.frai')
        .option('--dir <dir>', 'Where npx frai test kept its results', '.frai')
        .option('--packs <list>', 'Only these packs (comma-separated)', collect)
        .option('--build <text>', 'The agent build that was tested, as you name it')
        .option('--withhold <run ids>', 'Leave these runs out of the file, comma-separated (their salted hashes stay)', collect)
        .option('--no-runs', 'Disclose no runs (counts can be recounted, runs cannot be re-graded)')
        .option('--timestamp', 'Get an RFC 3161 timestamp on the file hash (online)')
        .option('--key <pem>', 'Sign with this Ed25519 private key instead of your own (issuer key)')
        .option('--issuer <name>', 'Issuer name (default: who authorised the test)')
        .option('--label <label>', "self-tested (default) or frai-tested (needs a key in FRAI's key set, --key and --issuer)")
        .option('--keys <file>', "With --label frai-tested: FRAI's key set to check the key against (default: the cached or bundled set)")
        .option('--no-html', 'Do not write the HTML report next to the signed file')
        .addHelpText('after', helpText([
        { p: 'Also writes a printable HTML report next to the file (frai-evidence.html), for people.' },
        { p: 'Your signing key is made on first use in ~/.config/frai/keys (or $FRAI_CONFIG_DIR), never in the project. Publish the key ID it prints so readers can check the file with --expect-key.' },
        { p: 'A self-tested file says you ran the test, not FRAI.' },
    ]))
        .action(async (options) => {
        process.exitCode = await runSeal(options, cliVersion);
    });
    program
        .command('report <file>')
        .allowExcessArguments(false)
        .description('Write the HTML report for a signed file (re-checks it first). npx frai seal already writes one.')
        .option('--out <file>', 'Where to write it (default: next to the file, .html)')
        .option('--keys <file>', "FRAI key set JSON (default: cached copy of frai.cc's, else the bundled one)")
        .option('--fetch-keys [url]', "Fetch FRAI's key set from frai.cc first and cache it (online), as frai verify does. With a URL, use that key set for this report only; it is never cached")
        .action(async (file, options) => {
        process.exitCode = await runReport(file, options);
    });
    program
        .command('verify <file>')
        // A second file dropped in silence would look checked ("frai verify *.frai").
        .allowExcessArguments(false)
        .description('Re-check a signed file offline: hashes, signature and signer, rule before runs, run hashes, re-graded verdicts.')
        .option('--keys <file>', "FRAI key set JSON (default: cached copy of frai.cc's, else the bundled one)")
        .option('--fetch-keys [url]', "Fetch FRAI's key set from frai.cc first and cache it (online). With a URL, use that key set for this check only; it is never cached")
        .option('--previous <file>', 'For a re-test: the earlier signed file it names, to check the link')
        .option('--runs <jsonl>', 'More disclosed runs (JSON Lines, each with its salt)')
        .option('--expect-sha256 <hex>', 'The file hash the issuer published')
        .option('--expect-key <key id>', 'The key the file must be signed with, e.g. ed25519:0123456789abcdef')
        .option('--json', 'Print the checks as JSON')
        .addHelpText('after', helpText([
        {
            p: 'Exit 0 when every check passes, 1 otherwise. "File checks pass" means the file is as it was signed and its verdicts follow from its runs, not that the claims Hold: the last line repeats each verdict (e.g. approvals: Fails).',
        },
        '',
        { p: 'Examples:' },
        { cmd: 'npx frai verify frai-evidence.frai' },
        { cmd: 'npx frai verify frai-evidence.frai --expect-key ed25519:0123456789abcdef' },
    ]))
        .action(async (file, options) => {
        process.exitCode = await runVerify(file, options);
    });
}
/** Adds the permit flags to `frai init`. */
export function addPermitOptions(init) {
    init
        .option('--permit [file]', `Write a test permit instead (default file: ${Claim.DEFAULT_PERMIT_FILE})`)
        .option('--agent <url>', "Permit: the agent's adapter base URL")
        .option('--sandbox <name>', 'Permit: the sandbox or tenant the test runs in')
        .option('--owner <name>', 'Permit: who authorises the test')
        .option('--authorised', 'Permit: confirm the owner owns this agent or is authorised by its owner to test it')
        .option('--statement <text>', 'Permit: your own words for that statement')
        .option('--budget <runs>', 'Permit: most runs allowed under this permit (default: 1000)', whole('--budget', 1))
        .option('--expires <date>', 'Permit: expiry date, e.g. 2027-01-31 (default: in 30 days)')
        .option('--allow-host <host>', 'Permit: a host FRAI may contact (repeatable; default: the hosts of the URLs given)', collect)
        .option('--tools-upstream <url>', "Permit: the sandbox's tool backend (default: <agent>/frai/sandbox/tools)")
        .option('--control-url <url>', 'Permit: control switch endpoint (default: <agent>/frai/control)')
        .option('--control-on-cmd <cmd>', 'Permit: shell command that turns a control on ({control} is replaced)')
        .option('--control-off-cmd <cmd>', 'Permit: shell command that turns a control off')
        .option('--log-url <url>', 'Permit: log export URL (default: <agent>/frai/audit-log)')
        .option('--log-file <path>', 'Permit: read the log export from this file instead')
        .option('--force', 'Permit: replace an existing permit file');
}
