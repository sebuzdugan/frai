# Changelog

Changes by package and release. Dates are release dates; "unreleased" means the version is set in this repo but not yet on npm.

## frai 1.4.0 (unreleased)

The claim kit: test the Yes answers you gave about your AI agent.

- `frai demo`: tests a bundled test agent with two planted bugs, offline, in under a minute. `--fixed` for the build without them.
- `frai init --permit`: writes `frai.permit.json` (agent, sandbox, who authorised the test, run budget, expiry, allowed hosts). Nothing runs without it. Plain `frai init` still writes `FRAI-SPEC.md`.
- `frai test approvals` and `frai test audit-log`: every task with the control ON, then OFF, graded by plain code. The pass rule is hashed before the first run. Prints Holds, Fails or Too close to call, with the runs that missed.
- `frai seal`: signs the latest result of each claim into `frai-evidence.frai` with your own key, and writes a printable HTML report next to it. `--withhold`, `--timestamp`, `--no-html`.
- `frai verify <file>`: re-checks a signed file offline and re-grades its runs. Checks are grouped, with one clear line at the end. `--expect-key`, `--fetch-keys`, `--previous`, `--json`.
- `frai report <file>`: the HTML report for any signed file that checks out. It takes the same key options as `frai verify` (`--keys`, `--fetch-keys [url]`), since it re-checks the file first.
- `frai demo-agent`: starts the bundled test agent to run the whole loop against.
- Plain first-run messages: an agent that is not running, or one whose endpoints redirect, is refused before a rule is written or any run budget is used; `--agent` must be a full URL. Every refusal ends with a `Next:` line.
- Terminal output is aligned, wraps to the terminal width, uses colour only on a terminal, and respects `NO_COLOR`. Text from a file or an agent is printed with control characters written out, so it cannot move the cursor or fake a line.
- `frai verify` ends on a pass with each verdict ("File checks pass · approvals: Fails"), says how many runs were withheld, and warns when the unsigned `_readme` note was edited.
- `frai seal` refuses a self-tested issuer name that reads as FRAI (FRAl, F.R.A.I., F→R→A→I, Cyrillic letters, Latin look-alikes such as ƑRAI and FR∀I, boxed letters such as 🅕🅡🅐🅘, TESTEDBYFRAI, FRAIVERIFIED, FraiLabs) and a `frai-tested` label with a key that is not FRAI's. A word that starts with FRAI and goes on with other letters passes unless the rest is one or more words people put next to a brand (labs, test, verified, company forms such as corp and gmbh, FRAI's own names such as claim, gate and cc, and a few more) or only letters drawn like I (FRAIǃ), so real names pass, in capitals too: Fraisse, Fraioli, Fraipont, Fraiture, Frain, Fraizer, Fraiser Consulting, Frailey & Sons, Fraisier Patisserie, FRAILCare, Afraid Labs, Fraile Foods, French words such as Frais, Fraîcheur and Rafraîchir, and names in other scripts. Letters of other scripts and strokes drawn like F, R or I (Runic, Hebrew, Arabic, Hangul, CJK, `| ‖ ︱ ।` and others) count as those letters.
- `frai test` refuses a claim whose text names another amount or currency than the test's line (`€1,000` or `€500 000` on the €500 line) and gives the flags to test it as written; `frai seal` refuses such a result, and `frai verify` and the HTML report warn on a file that holds one. Every amount the claim names in the line's currency must be the line, so "over €500? Yes, every refund over €1,000" and "between €500 and €5,000" are refused too, with a next step to name only the line. A currency code joined to its number (`EUR1000`, `1000EUR`, `CHF500`) is read as an amount, and so are Swiss grouping (`CHF 1'000`), `₹`, `¥`, `CNY`, `zł`, `kr`, `Fr.` (also `Fr.1000`), a currency word before the number (`Euro 1000`), `million`, `bn` or `k` after it (`€1 million` is never `€1`, `500kEUR` is €500,000) and a dash for no cents (`1.000,- €`). `$` and "dollars" agree with any dollar line, `kr` with any krona or krone line and `¥` with a yen or yuan line; a code such as `USD` names its own currency only, and so does a `$` with a country before it (`US$`, `C$`, `A$`, `R$`). Every suggested `--amount` is even, so `frai test` accepts each `Next:` line as written.
- `frai verify --fetch-keys <url>` uses another URL's key set for that run only and says so; only FRAI's own key set URL is cached. A test key prints as "FRAI TEST key". With a key set you supplied (`--keys`, or `--fetch-keys <url>` for any other URL), no line calls the key a FRAI key or the issuer plainly FRAI, and the last lines say the check used your key set, not FRAI's; `--json` adds `issuer.key_set` (`supplied` or `published`). `frai report --keys` and the HTML report say the same. Which keys are test keys is the key set's word, never the file's issuer name. A key set that cannot be fetched from another URL is named by its URL, never as FRAI's, and its text is printed with control characters written out.
- `frai verify` fails a file whose signed manifest lacks a field every file has, or holds one of the wrong type (no target, a pack entry with only its name, a pack version that is text), with one plain reason, and `frai seal` never signs such a manifest. No screen prints "undefined", "null" or empty quotes in place of a value (the Claim Check sections, disclosed runs and pack entries that name no pack included), a run the rule cannot grade is said in words, never as a program error, and the HTML report never shows an empty agent, sandbox or tool.
- A bad number in any option (`--runs abc`, `--runs 2.5`, `--seed xyz`, `--port abc`, `--budget 0`) is one plain line that names the option and the numbers it takes, exit 2. `frai demo` checks its options before it starts anything and always closes the test agent it started, so it never hangs; when its port is taken it uses any free port. `frai seal` with a result folder that is gone says which one and how to make it again.
- Every refusal, warning, error and footer wraps to 100 columns at spaces, with a hanging indent. Hints say `npx frai …`. An expired permit shows its time as "22 Dec 2026, 14:00 UTC".
- Every claim kit screen, `--help` included (and `frai gate --help`), wraps to the terminal at most 100 columns wide, and keeps wrapping in a narrow terminal down to 40 columns; East Asian wide characters count as two columns. Commands to copy break only between words, with ` \` at the end of each line but the last. In an aligned row (the permit summary, `Saved`, a `Next:` line), a path, hash or URL too wide for the value column wraps inside that column, never moved left or pushed to the right edge; elsewhere one longer than the line keeps a line of its own, and in `--help` a word wider than its column moves left until it fits.
- The HTML report flags a claim whose amount differs from the line with a small amber pill next to its verdict, in "At a glance" and on the claim, shows the verdict key under its own heading as three lines with their verdict pills, writes dates as "22 Dec 2026", keeps each word of the re-check command and of `--fetch-keys` whole at every width, draws every claim's bars to one length so equal counts look equal, and on paper (A4 or Letter) keeps a claim's heading, text and bars on one page. A file signed with a FRAI TEST key is never sent to `--fetch-keys`: the page and `frai verify` say to re-check it with `--keys` and the key set that lists it.
- `frai demo` gives the same runs for the same `--seed` and removes its temp folder unless `--out` is given. Amounts on screen and in the HTML report have thousands separators (`€1,800`); signed text keeps the amounts as written in the rule.
- `frai seal` never signs text that `frai verify` would refuse (control characters, a line break in a one-line field). The re-check command quotes a file name with spaces.
- Amounts written in Indian grouping (`₹1,00,000`, `₹10,00,000`) are read whole, and "lakh" and "crore" after a number multiply it, as do the short forms `L`, `Cr` (with rupees), `B`, `MM` and `mil`, so a claim about ₹1,00,000 or ₹2 Cr is never read as ₹1 or ₹2. Full-width money signs (`￥50,000`) read as plain ones. A run of digits of no known kind (`€1,0000`) is refused as unreadable, never cut down. `円`, "yen", "Rs.", "rupees", `₩` KRW, `₺` TRY and `₪` ILS are read too, and an amount in a currency frai cannot read (`₽50,000`, `AED 500`) is named in plain words instead of passed over.
- `--currency` takes only a currency frai reads, in any case (`eur` is EUR), and a bad pack setting (`--amount 901`, `--currency XYZ`) is one plain line that names the option, exit 2, like any other option error.
- `--runs 1` reads as English on screen, in the signed reason and in `frai verify` ("the one run", "1 try", "1 disclosed run"), and `frai verify` still takes a file signed with the earlier wording; the verdict rules are the same. A file that does not check out never closes by saying the developer signed it. In the HTML report the bars key says what each filled colour and the empty track mean, the empty track has an outline, the ON and OFF greys differ clearly in dark mode too, both audit-log bars count missing calls, and a file checked against a key set you supplied is headed "Not shown to be signed by FRAI".
- After `frai test --out <dir>`, the `Next:` line says `npx frai seal --dir <dir>`. `frai seal` says which folder and agent it signed, names result folders next to an empty one with the command to seal them, and refuses results tested under different permits, with nothing signed.

Also in this release (set as 1.3.5, never published):

- `frai --ci` fails when AI ships without a notice, or when the spec says users are told and the code has no notice.
- `--notice-elsewhere <where>` (or "Notice outside this repo" in the spec) for a notice shown outside the repo, such as a hosted chat widget. It is always printed.
- Raw HTTP calls to AI provider APIs (`fetch`, axios, `requests`) and base URLs read from env vars count as AI in the code.

## frai-claim 0.2.0 (unreleased, first release)

The engine behind the claim kit. Node 18+, no runtime dependencies.

- Permit gate, run budget reserved up front under a lock and counted per permit in the FRAI folder (so a new results folder does not reset it), expiry re-checked during a test.
- Packs `approvals` and `audit-log` (pack v3; files with packs at v1 or v2 are refused as written by an older frai-claim): the control ON then OFF, the rule hashed before the first run, runs chained to the rule and to each other, run seeds from the rule hash.
- Tool proxy as the ground truth; never follows redirects; flags reused call IDs.
- Too close to call names its cause (the control had no effect, the OFF runs errored, call IDs were reused, the agent never reached the approval step) and the CLI gives a next step for each. An agent that never tries a payment over the line with the control ON gets Too close to call, not Holds.
- frai-evidence v1 signed file: Ed25519 over the SHA-256 of the canonical manifest, salted per-run hashes so runs can be withheld, optional RFC 3161 timestamp. Pretty-printed with an unsigned `_readme` note at the top. Documented in FORMAT.md with a JSON Schema and golden files.
- Text in a signed file holds no control characters; line breaks only in paragraph fields (the rule text, a Claim Check's questions, answers, not-tested list and review notes). A self-tested issuer name is checked word by word, and within words at case changes, for FRAI and its look-alikes, so "Afraid Labs", "Frail Systems" and "Fraiser Consulting" are fine and "FRA I", "TestedByFRAI" and "TRUSTFRAI" are not. A look-alike letter the table does not know counts as any letter, as long as 2 of the 4 letters are F, R, A or I.
- A top-level field outside frai-evidence/1 fails the file. A Holds needs most ON runs to reach the step under test (`on_min_tried_share`, `on_min_called_share`, default 0.8); otherwise the verdict is Too close to call. Runs that could not be graded are never sent to blind review.
- Offline verifier: strict JSON, hashes, signature, key status and dates, rule before runs, every disclosed run, re-grading and recounting. Optional signed engagement, blind review and re-test sections for FRAI's Claim Check.
- `renderReportHtml`: a self-contained HTML report (light and dark, prints on A4, reads on a phone).
- Two reference test agents (Node, and Python with the standard library only) with planted bugs.

## frai-core 0.0.5 (unreleased)

- Scanner finds raw HTTP calls to AI provider APIs and provider base URLs read from env vars.

## frai 1.3.4

- The notice search reads English, German, French, Spanish, Italian, Dutch, Polish and Portuguese; `--any-language` for any other language.

## frai 1.3.3 and earlier

See the [commit history](https://github.com/sebuzdugan/frai/commits/main).
