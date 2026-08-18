import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { resolveCli } from "@/lib/clis";
import { careerOpsRoot, readMemory, findReportFile, readLanguageConfig } from "@/lib/career-ops";
import { resolvePdfPaths, type PdfPaths } from "@/lib/pdf-paths.mjs";
import { renderAndMarkPdf } from "@/lib/pdf-render.mjs";
import { acquireTrackerWrite, releaseTrackerWrite } from "@/lib/core/run-registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 800; // a real oferta evaluation / pdf-mode CV tailoring + render is heavy and multi-step

// The web ORCHESTRATES the real career-ops engine — it does NOT reimplement it.
// kind "evaluate" runs the REAL modes/oferta.md and persists the canonical
// artifacts (A–F report + tracker row) via the SAME scripts the CLI uses
// (reserve-report-num.mjs → reports/ → batch/tracker-additions/ → merge-tracker.mjs),
// so a web evaluation is byte-identical to a CLI one (single source of truth, no
// drift). kind "research" stays read-only. Streams progress as NDJSON events.
type BuildPromptArgs = { kind: string; input: string; memory: string; today: string; pdfPaths?: PdfPaths };

function buildPrompt({ kind, input, memory, today, pdfPaths }: BuildPromptArgs): string {
  // AGENTS.md "Output Language vs Market Modes" composition rule: language.output
  // governs prose, language.modes_dir only supplies market vocabulary/context. The
  // CLI picks this up interactively by reading AGENTS.md + profile.yml itself, but
  // this route hands the agent a single one-shot prompt — so the directive (and,
  // for "evaluate", the market-specific mode FILE) must be injected explicitly or
  // a configured market mode silently does nothing in a web-triggered run.
  const lang = readLanguageConfig();
  const marketNote =
    lang.modesDir !== "modes"
      ? ` Also read ${lang.modesDir}/_shared.md for this market's vocabulary, benefits, and legal concepts, and keep those terms (explained in the output language) where relevant.`
      : "";
  const languageDirective = `\n\nWrite all human-facing output in "${lang.output}" regardless of the language of these instructions or the job description.${marketNote}\n`;
  // Every file path given above is already exact (no wildcard, no guessing
  // required) — some agent CLIs default to a cautious "look around first"
  // habit (list directories, run a find/grep) before reading a named file,
  // which is pure wasted latency here since the path never needed discovering.
  // Cheap to state, and it's the one lever available regardless of which CLI
  // backend the run is spawned through.
  const noSearchDirective = `\n\nEvery file path given in these instructions is already exact except the one \`*\` wildcard (the report filename, whose date/slug suffix is genuinely unknown) — read exact paths directly and resolve the wildcarded one with a single targeted glob. Do not otherwise search, list directories, or explore the workspace "to be safe"; that only adds latency for no benefit.\n`;
  const mem = (memory.trim() ? `\n\nDurable notes about the user (from their profile):\n${memory.trim()}\n` : "") + languageDirective + noSearchDirective;
  // The evaluate/pdf/research report formats are long BY DESIGN (that's the
  // actual deliverable) — this directive is scoped only to the assistant-
  // drafted-message kinds, where the failure mode is the opposite: echoing
  // back the mode file's own authoring framework (sentence-by-sentence
  // breakdowns, restated reasoning) instead of just the usable result.
  const concise = " Be concise: give the answer, not a writeup of how you got there — no restating your own methodology, no repeating the same content in two different formats.";
  if (kind === "research") {
    return `You are investigating the user's OWN work / portfolio to surface job-search-relevant strengths, headless. Investigate the target (use WebFetch for URLs; read local files if referenced) and report: what it is, why it is impressive, and how to leverage it in their job search — which roles/claims it supports and how to frame it on a CV. Be specific, honest, and encouraging.${mem}

End with EXACTLY one final line: VERDICT: {0-5 signal strength}/5 — {why it helps their search, ≤12 words}

Target: ${input}`;
  }
  if (kind === "pdf") {
    // The agent tailors content only — it never renders the PDF itself. Rendering
    // launches a real browser, which an agent CLI's own sandbox may block with no
    // human present to approve an escalation (headless/web-triggered run, #2172).
    // The backend (a plain Node process, no CLI sandbox) renders after this closes.
    return `You are tailoring the user's ATS-optimized CV for application #${input}, headless, on their machine. Run the REAL career-ops "pdf" mode's CONTENT step — follow modes/pdf.md EXACTLY for tailoring (do not improvise a format).
1. Read modes/pdf.md, cv.md, config/profile.yml, and the evaluation report at reports/${input}-*.md (for the JD keywords + analysis).
2. Tailor the CV per modes/pdf.md: inject the JD's keywords into the summary + first bullets, reorder experience by relevance, build the competency grid, pick the top 3–4 projects. NEVER invent skills — only reword REAL experience using the JD's vocabulary.
3. Fill templates/cv-template.html's {{...}} placeholders with the tailored content; write the HTML to EXACTLY this path: ${pdfPaths?.html}
4. Decide the page format for this company (letter for US/Canada, else a4) and write EXACTLY this JSON (nothing else) to EXACTLY this path: ${pdfPaths?.meta}
   {"format": "letter"} or {"format": "a4"}
Do NOT run generate-pdf.mjs yourself and do NOT render a PDF — the platform renders it after you finish, from the HTML and format file you wrote. Do NOT touch data/applications.md — the platform updates the tracker's PDF column itself, only after a confirmed successful render. Do not submit anything anywhere.

End with EXACTLY one final line: VERDICT: {5 if the HTML and format file were written, else 1}/5 — {a one-line summary, ≤12 words}`;
  }
  if (kind === "contacto") {
    return `You are running the career-ops "contacto" mode, headless, on the user's own machine, for application #${input}. Follow modes/contacto.md's persona logic (LinkedIn power move variant, unless the report context clearly calls for the Greeting variant) — but the OUTPUT must stay lean and directly usable, not a methodology writeup.

1. Read modes/contacto.md, cv.md, config/profile.yml, and the evaluation report at reports/${input}-*.md for company/role context.
2. SPEED MATTERS — this only needs to end with ONE well-chosen primary target, not a full roster, so don't search like it does. Try the hiring manager/team lead first (usually the strongest primary at this stage) with 1-2 targeted WebSearch calls; only search for a recruiter or peer as a fallback if that comes up empty. Stop searching the moment you have ONE confirmed, useful target — do not keep searching to round out a complete list nobody asked for. 3 WebSearch calls total is a hard ceiling; best-effort and no login, so state plainly when a target can't be confirmed instead of guessing a name.
3. Per modes/contacto.md's own selection step, pick ONE primary target (whoever benefits most from this candidate) and write their FULL ready-to-send message.
4. List any other genuinely viable targets as ONE line each (name/role + the single reason to reach them) — do NOT draft a full message or sentence-by-sentence breakdown for every contact type found; that is authoring guidance for you, not something to echo back to the user.
5. Enforce modes/contacto.md's Message rules strictly — this is the part people actually notice: no "Saw the [role] at [company]" opener (the single most recognizable mass-outreach tell), no resume-bullet phrasing pasted mid-sentence, vary the sentence rhythm instead of three uniform robotic sentences, and end on a genuine question the recipient can answer in one line — not a flat "happy to share my CV" statement that gives them nothing to react to.

OUTPUT FORMAT — keep it to exactly this, nothing more:
- Primary target: name, role, one-line why them.
- The message itself, ready to copy-paste as-is, then its character count against the platform limit.
- Other targets worth trying, one line each (omit this line entirely if there's only one real target).${mem}${concise}

This is DRAFT-ONLY: do NOT write to data/contacts.tsv or any other file, do NOT send, submit, connect, or open anything.

End with EXACTLY one final line: VERDICT: {0-5 confidence you found a real, useful contact}/5 — {who to message first, ≤12 words}`;
  }
  if (kind === "deep") {
    return `You are running the career-ops "deep" mode, headless, on the user's own machine, for application #${input}. modes/deep.md defines 6 research axes — ACTUALLY RESEARCH and ANSWER them yourself using WebSearch/WebFetch; do not just emit a prompt for another tool to run later.

1. Read modes/deep.md, cv.md, config/profile.yml, and the evaluation report at reports/${input}-*.md for company/role context.
2. Research and answer all 6 axes (AI Strategy, Recent moves, Engineering culture, Likely challenges, Competitors & differentiation, Candidate angle) with SPECIFIC, current findings. If something can't be found, say so plainly rather than inventing it.
3. Ground axis 6 (Candidate angle) ONLY in real experience already present in cv.md/config/profile.yml — never fabricate a claim.${mem}${concise}

End with EXACTLY one final line: VERDICT: {0-5 how much this changes interview prep}/5 — {the single sharpest insight, ≤12 words}`;
  }
  if (kind === "cover") {
    return `You are running the career-ops "cover" mode, headless, on the user's own machine, for application #${input}. Follow modes/cover.md's structure and rules, but SKIP its interactive confirmation checkpoints (Step 3 research sync, Step 4 keyword list, Step 5 gap conversation) since no one is present to answer them — proceed with your own best-effort synthesis/defaults instead, and flag any assumption or unresolved gap in a short "Assumptions" line right before the letter.

1. Read modes/cover.md, modes/_writing.md, cv.md, config/profile.yml, modes/_profile.md (if present), article-digest.md (if present), and the evaluation report at reports/${input}-*.md for JD + company context.
2. Run the Step 3 company research (3 WebSearch queries) and synthesize 2-3 sentences.
3. Extract JD keywords (Step 4) and mirror them per the rules — never invent skills, only reword real experience already in cv.md.
4. Draft the full cover letter per modes/cover.md's template, length, and tone rules.${mem}${concise}

This is DRAFT-ONLY: do not write any file, do not send or submit anything.

End with EXACTLY one final line: VERDICT: {0-5 how ready-to-send this draft is}/5 — {one thing worth double-checking, ≤12 words}`;
  }
  if (kind === "email") {
    return `You are running the career-ops "email" mode, headless, on the user's own machine, for application #${input} — draft ONLY the standard application email variant (not "stuck" or "noshow").

1. Read modes/email.md, modes/_writing.md, cv.md, config/profile.yml, modes/_profile.md (if present), modes/_custom.md (if present), voice-dna.md (if present), and the evaluation report at reports/${input}-*.md for company/role/PDF-status context.
2. Check data/pdf-index.tsv (or the report's PDF column) — if a tailored CV already exists, name it as the attachment; otherwise say the CV needs generating first (via "Generate tailored CV") or attaching manually.
3. Draft the subject line, email body, a short attachment checklist, and a contact block, per modes/email.md's structure.${mem}${concise}

This is DRAFT-ONLY: never send, never submit, never click send.

End with EXACTLY one final line: VERDICT: {0-5 how ready-to-send this draft is}/5 — {one thing worth double-checking, ≤12 words}`;
  }
  if (kind === "training") {
    return `You are running the career-ops "training" mode, headless, on the user's own machine, evaluating a course or certification for their job search. Follow modes/training.md's 6-dimension framework EXACTLY (North Star alignment, Recruiter signal, Time and effort, Opportunity cost, Risks, Portfolio deliverable) and give exactly one of its three verdicts (DO / DON'T DO / DO WITH TIMEBOX).

1. Read modes/training.md, cv.md, config/profile.yml, and modes/_profile.md (if present) to ground this in the user's actual target roles, timeline, and existing skills.
2. If the input below is a URL, use WebFetch to read the course page; otherwise treat it as a course/cert name and use WebSearch to find its syllabus, provider reputation, and typical time commitment.
3. Score all 6 dimensions with a short justification each, then give ONE clear verdict: a 4-12 week plan with weekly deliverables (DO), a condensed essentials-only plan with a max-week cap (DO WITH TIMEBOX), or a better alternative with justification (DON'T DO).${mem}${concise}

This is evaluation only — do not enroll, purchase, or submit anything.

End with EXACTLY one final line: VERDICT: {0-5 how worth doing this is}/5 — {DO / DON'T DO / DO WITH TIMEBOX, ≤12 words}

Course/certification to evaluate: ${input}`;
  }
  if (kind === "fix-portal") {
    return `A company's job-portal ATS slug is BROKEN — career-ops can no longer scan it, so it silently disappears from every future scan. Repair it (headless, on the user's machine):
1. Run \`node verify-portals.mjs --add "${input}"\` — it probes Greenhouse/Ashby/Lever for the company's correct ATS slug and prints the suggested ats + slug.
2. Open portals.yml, find the "${input}" entry under tracked_companies, and update its careers_url (and any api/slug field) to the suggested WORKING ATS URL. Change ONLY this one company; preserve all other YAML structure, comments and formatting exactly.
3. Re-run \`node verify-portals.mjs\` and confirm "${input}" now shows ✅ live (not ❌).
If NO slug variant resolves, say so clearly and leave portals.yml unchanged. Never touch any other company.

End with EXACTLY one final line: VERDICT: {5 if now live, else 1}/5 — {what you changed, ≤12 words}`;
  }
  // evaluate (default) — run the REAL oferta mode + persist canonically
  return `You are running the OFFICIAL career-ops job evaluation, HEADLESS, on the user's own machine. Today is ${today}. Run the REAL career-ops evaluation — do NOT improvise your own scoring.

1. Read ${lang.evalModeFile} — the market-appropriate evaluation mode resolved from config/profile.yml's language.modes_dir — and follow it EXACTLY (blocks A–F, G posting-legitimacy, and the Machine Summary; if this file uses different block letters/labels than the default modes/oferta.md, keep ITS labels, don't force English ones). Ground the fit in THIS person: read cv.md, config/profile.yml and modes/_profile.md. Use WebFetch to read the posting (you are headless — Playwright is unavailable, so use WebFetch and mark the report header "Verification: unconfirmed (batch mode)").

2. Persist the result CANONICALLY so the web and the CLI share ONE source of truth:
   a. Reserve a report number: run \`node reserve-report-num.mjs\` — its stdout is a 3-digit number (e.g. 035).
   b. Write the full report to reports/{num}-{company-slug}-${today}.md  (company-slug = company lowercased, non-alphanumerics → hyphens).
   c. Append ONE row of 9 TAB-separated columns to batch/tracker-additions/{num}-{company-slug}.tsv, in THIS exact order (real \\t tabs, status BEFORE score):
      {num}\t${today}\t{Company}\t{Role}\t{CanonicalStatus e.g. Evaluated}\t{score}/5\t❌\t[{num}](reports/{num}-{company-slug}-${today}.md)\t{one-line note}
   d. Merge into the tracker: run \`node merge-tracker.mjs\` (it dedupes by company+role+report-num, validates the status, and writes data/applications.md — NEVER edit applications.md by hand).

3. NEVER submit an application, fill no forms, contact no one. This is evaluation + persistence ONLY.${mem}

After everything above is written and merged, output EXACTLY one final line, nothing after it:
VERDICT: {score}/5 — {reason in 12 words or fewer}

Posting URL: ${input}`;
}

export async function POST(req: Request) {
  let body: { kind?: string; input?: string; cliId?: string };
  try {
    body = await req.json();
  } catch {
    return new Response(JSON.stringify({ error: "bad json" }), { status: 400 });
  }
  const { kind = "evaluate", input, cliId } = body;
  if (!input || !cliId) {
    return new Response(JSON.stringify({ error: "input and cliId required" }), { status: 400 });
  }
  const resolved = resolveCli(cliId);
  if (!resolved) {
    return new Response(JSON.stringify({ error: `CLI '${cliId}' not found` }), {
      status: 404,
      headers: { "Content-Type": "application/json" },
    });
  }
  const { spec, binPath } = resolved;

  // These run the REAL core (modes/scripts), not just data — fail clearly if the
  // root is incomplete instead of faking it.
  const needsScript: Record<string, string> = { evaluate: "modes/oferta.md", "fix-portal": "verify-portals.mjs", pdf: "generate-pdf.mjs" };
  const required = needsScript[kind];
  if (required && !fs.existsSync(path.join(careerOpsRoot(), required))) {
    return new Response(
      JSON.stringify({
        error: `This needs a complete career-ops checkout (${required}). CAREER_OPS_ROOT has data only — point it at a full checkout.`,
      }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  // An A–F score is meaningless without a CV to score against — the CLI would
  // hallucinate a fit narrative and still emit a VERDICT. Require cv.md first.
  if ((kind === "evaluate" || kind === "pdf") && !fs.existsSync(path.join(careerOpsRoot(), "cv.md"))) {
    return new Response(
      JSON.stringify({ error: "Add your CV first so I can score this against you — drop it on the home page." }),
      { status: 400, headers: { "Content-Type": "application/json" } },
    );
  }

  const today = new Date().toISOString().slice(0, 10);

  // Precompute deterministic scratch + final paths so the agent never chooses
  // its own filenames — the backend owns naming and, later, rendering (#2172).
  let pdfPaths: PdfPaths | undefined;
  if (kind === "pdf") {
    const pathsResult = resolvePdfPaths(input, today, careerOpsRoot(), findReportFile);
    if (!pathsResult.ok) {
      return new Response(JSON.stringify({ error: pathsResult.error }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    pdfPaths = pathsResult.paths;
    // Clear any stale scratch artifacts left by an earlier run of this same
    // report before the agent starts, so their existence after this run
    // genuinely proves THIS run produced them. Without this, a re-run whose
    // agent emits some output and exits cleanly but doesn't actually
    // (re)write the HTML could pass the honesty gate on a leftover file from
    // a prior attempt and render/report stale content as if it were fresh.
    for (const p of [pdfPaths.html, pdfPaths.meta]) {
      // force:true already suppresses "doesn't exist" internally, so anything
      // reaching this catch is a real failure (permissions, etc.) — silently
      // swallowing it would defeat the invariant this whole block exists for:
      // an un-cleared stale file could then pass the later existence+non-empty
      // check as if it were fresh.
      try {
        fs.rmSync(p, { force: true });
      } catch (err) {
        console.warn(`Failed to clear stale PDF scratch artifact ${p}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  const prompt = buildPrompt({ kind, input, memory: readMemory(), today, pdfPaths });

  const isClaude = cliId === "claude";
  // Tool scope by kind (comma-separated lists; disallowedTools is the hard
  // guardrail). 'evaluate'/'fix-portal' run the REAL mode + persist canonical
  // artifacts → they need Write + Bash (reserve-report-num / merge-tracker /
  // verify-portals). 'pdf' only tailors content and writes the HTML + format
  // sidecar (Write, no Bash — deliberately: the backend renders the PDF itself
  // afterward via renderAndMarkPdf, see pdf-render.mjs; granting Bash here would
  // let the agent improvise its own render/fallback exactly like the #2172
  // incident this fix closes). 'research' stays fully read-only. Task
  // (sub-agents) is always blocked (runaway cost). NEVER auto-submits — that is
  // a prompt-level guarantee.
  const tools =
    kind === "evaluate" || kind === "fix-portal"
      ? { allowed: "Read,WebFetch,WebSearch,Write,Edit,Bash,Glob,Grep", disallowed: "Task,NotebookEdit" }
      : kind === "pdf"
        ? { allowed: "Read,WebFetch,WebSearch,Write,Edit,Glob,Grep", disallowed: "Bash,Task,NotebookEdit" }
        : { allowed: "Read,WebFetch,WebSearch,Glob,Grep", disallowed: "Bash,Write,Edit,NotebookEdit,Task" };
  const args = isClaude
    ? ["-p", prompt, "--output-format", "stream-json", "--verbose", "--include-partial-messages",
       "--permission-mode", "acceptEdits",
       "--allowedTools", tools.allowed,
       "--disallowedTools", tools.disallowed]
    : spec.args(prompt);

  // For write-needing kinds, snapshot reports/ so we can verify the worker
  // actually persisted (non-Claude CLIs lack Write auth and silently no-op).
  const reportsDir = path.join(careerOpsRoot(), "reports");
  const listReports = () => {
    try {
      return fs.readdirSync(reportsDir).filter((f) => f.endsWith(".md"));
    } catch {
      return [] as string[];
    }
  };
  const persists = kind === "evaluate";
  const reportsBefore = persists ? listReports() : [];
  // Tracker-mutating runs hold a write token so a row delete can't race their merge
  // (tracker.mjs delete doesn't yet share a lock with merge-tracker — see run-registry).
  const writeToken = kind === "evaluate" || kind === "pdf" ? acquireTrackerWrite() : null;

  const child = spawn(binPath, args, { cwd: careerOpsRoot(), env: process.env });
  const enc = new TextEncoder();

  // `closed` + kill timer in the OUTER scope so cancel() (client disconnect) can
  // flip `closed` before the child's late handlers run, and send() is try/catch'd —
  // otherwise a late enqueue onto a closed controller throws uncaught (see #1155).
  let closed = false;
  let killer: ReturnType<typeof setTimeout> | undefined;
  // pdf-kind's render+mark work (renderPdf, below) keeps running detached even
  // after the agent child closes — and even after a client disconnect fires
  // cancel(). Track its promise so cancel() can defer releasing writeToken
  // until that work actually settles, instead of releasing the tracker-delete
  // guard while mark-pdf-ready.mjs is still actively writing applications.md.
  let pdfRenderPromise: Promise<void> | null = null;
  let writeTokenReleased = false;
  const releaseWriteTokenOnce = () => {
    if (writeToken !== null && !writeTokenReleased) {
      writeTokenReleased = true;
      releaseTrackerWrite(writeToken);
    }
  };
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let buf = "";
      let emittedText = false; // any assistant text delta → the CLI actually ran
      let sawError = false;
      let lastTokens = 0; // per-run token cost from the Claude result event (#6) — local only
      let lastCostUsd: number | null = null;
      // pdf-mode's agent only tailors content now (rendering moved to the
      // backend, #2172) — but its killMs still has to leave real headroom
      // inside the route's overall maxDuration (800s): the render+mark phase
      // (renderPdf, below) starts only after this timer's window and has no
      // timeout of its own, so an agent that runs close to its full budget
      // would otherwise leave the platform's hard maxDuration cutoff to kill
      // generate-pdf.mjs mid-render. 600s agent / ~200s render is ample —
      // a Chromium PDF render normally takes low tens of seconds even with a
      // cold Playwright launch.
      const killMs = kind === "pdf" ? 600_000 : 285_000;
      killer = setTimeout(() => {
        try { child.kill("SIGTERM"); } catch { /* ignore */ }
      }, killMs);
      const send = (obj: unknown) => {
        if (closed) return;
        try { controller.enqueue(enc.encode(JSON.stringify(obj) + "\n")); } catch { closed = true; }
      };
      const close = () => {
        if (!closed) {
          closed = true;
          if (killer) clearTimeout(killer);
          releaseWriteTokenOnce();
          try { controller.close(); } catch { /* */ }
        }
      };

      child.stdout.on("data", (d: Buffer) => {
        if (closed) return;
        if (!isClaude) {
          emittedText = true;
          send({ type: "text", text: d.toString() });
          return;
        }
        buf += d.toString();
        let nl: number;
        while ((nl = buf.indexOf("\n")) !== -1) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          try {
            const ev = JSON.parse(line);
            if (ev.type === "stream_event") {
              const e = ev.event;
              if (e?.type === "content_block_start" && e.content_block?.type === "tool_use") {
                send({ type: "tool", name: e.content_block.name });
              } else if (e?.type === "content_block_delta" && e.delta?.text) {
                emittedText = true;
                send({ type: "text", text: e.delta.text });
              }
            } else if (ev.type === "system" && ev.subtype === "init") {
              send({ type: "status", label: "Agent ready" });
            } else if (ev.type === "result") {
              // Capture the per-run cost; the authoritative "done" is sent on close
              // (so the honesty gate decides done-vs-error first). Tokens = the same
              // formula /api/usage uses: input + output + cache-creation.
              const u = ev.usage || {};
              lastTokens = (u.input_tokens || 0) + (u.output_tokens || 0) + (u.cache_creation_input_tokens || 0);
              if (typeof ev.total_cost_usd === "number") lastCostUsd = ev.total_cost_usd;
            }
          } catch {
            /* partial line */
          }
        }
      });
      child.stderr.on("data", (d: Buffer) => {
        const s = d.toString();
        // Widened: auth/login/quota failures are the most common real error and
        // the old narrow regex missed them (silent false "success").
        if (/error|denied|fatal|not found|unauthorized|forbidden|auth|login|credential|api[ -]?key|quota|rate limit|not authenticated/i.test(s)) {
          sawError = true;
          send({ type: "error", msg: s.trim().slice(0, 200) });
        }
      });
      // Render + mark-tracker-ready live in pdf-render.mjs (plain, dependency-
      // injected, unit-tested) so the render-then-mark orchestration isn't
      // buried untested inside this transport-layer closure. Runs generate-
      // pdf.mjs and mark-pdf-ready.mjs as plain Node child processes — no agent
      // CLI or its sandbox involved — so a browser launch never depends on an
      // interactive approval nobody is present to grant in a headless/web-
      // triggered run (#2172). The tracker is marked ✅ only after a CONFIRMED
      // successful render, not optimistically — same honesty-gate discipline as
      // the evaluate path below.
      const renderPdf = async (paths: PdfPaths) => {
        send({ type: "status", label: "Rendering PDF…" });
        // renderAndMarkPdf is designed to resolve, never throw — but this is
        // the one place nothing else awaits or catches this promise (cancel()
        // only attaches a .finally for the write-token release), so an
        // unexpected exception here must still close the stream instead of
        // leaving it — and the write-token — open until process shutdown.
        try {
          const result = await renderAndMarkPdf({
            spawnFn: spawn,
            execPath: process.execPath,
            root: careerOpsRoot(),
            pdfPaths: paths,
            reportNum: input,
          });
          if (result.kind === "render-failed") {
            send({ type: "error", msg: result.error.slice(0, 200) });
            return;
          }
          // Non-fatal issues (missing format sidecar, tracker not marked) still
          // surface here rather than only in a server log nobody sees.
          for (const w of result.warnings) send({ type: "text", text: `⚠️ ${w}\n` });
          send({ type: "done", tokens: lastTokens, costUsd: lastCostUsd });
        } catch (e) {
          send({ type: "error", msg: `PDF rendering crashed unexpectedly: ${e instanceof Error ? e.message : String(e)}`.slice(0, 200) });
        } finally {
          close();
        }
      };

      child.on("error", (e) => { send({ type: "error", msg: e.message }); close(); });
      child.on("close", (code) => {
        // A client disconnect can fire cancel() (which kills `child`) before
        // this event finally arrives — killing a process doesn't make its
        // 'close' event disappear, just delays it. Without this guard a pdf
        // run could still start a brand-new render (and re-touch the tracker)
        // after the stream — and its writeToken guard — is already gone.
        if (closed) return;
        const cleanExit = code === 0; // non-zero OR null (killed/signal) = NOT clean
        // Shared by both honesty gates below: a CLI that produced no output at
        // all is the same failure mode whether it was evaluating or tailoring
        // a PDF — one place for the condition/message pair instead of two.
        const noOutputError = (): string | null => {
          if (!emittedText && !sawError && !cleanExit) return "The CLI exited with an error — is it installed and authenticated?";
          if (!emittedText && !sawError) return "The CLI produced no output — is it installed and authenticated? (career-ops is best on Claude Code.)";
          return null;
        };

        if (kind === "pdf") {
          // Non-empty, not just existing: paired with clearing pdfPaths.html/meta
          // before the agent started (above), this proves the file is both fresh
          // (not a leftover from an earlier run of this same report) and real
          // (not a zero-byte artifact from a half-finished write).
          const wroteHtml = pdfPaths !== undefined && fs.existsSync(pdfPaths.html) && fs.statSync(pdfPaths.html).size > 0;
          // Same honesty-gate shape as below, plus the actual bug-fix check: verify
          // a real HTML artifact exists before ever reporting success (previously
          // nothing checked this, so an agent that improvised past a failure — e.g.
          // falling back to wkhtmltopdf — could still report a fake "done").
          const baseErr = noOutputError();
          if (baseErr) {
            send({ type: "error", msg: baseErr });
          } else if (!wroteHtml || !cleanExit || sawError || !pdfPaths) {
            send({ type: "error", msg: "This run didn't produce a tailored CV to render, so no PDF was generated — re-run it to verify." });
          } else {
            // Tracked so cancel() can defer releasing writeToken until this
            // settles; close() happens once rendering finishes, not here.
            pdfRenderPromise = renderPdf(pdfPaths);
            return;
          }
          return close();
        }

        const newReportName = listReports().find((f) => !reportsBefore.includes(f));
        const wroteReport = newReportName !== undefined;
        // {num}-{company-slug}-{date}.md — the leading digits are the tracker
        // number the client needs to link to /pipeline/{num}.
        const reportNum = newReportName?.match(/^0*(\d+)-/)?.[1];
        // Honesty gate (#9): a green "done" with a parsed score requires a CLEAN exit,
        // real output, AND (for evaluations) a report actually written. Anything else
        // is surfaced — an errored run must never be banked as a confident score.
        const baseErr = noOutputError();
        if (baseErr) {
          send({ type: "error", msg: baseErr });
        } else if (persists && !wroteReport) {
          // The worker ran but never wrote the report/tracker row (e.g. a CLI
          // without file-write authorization) — surface it instead of a fake score.
          send({ type: "error", msg: "This evaluation didn't save a report, so it's not in your tracker. Full evaluation is verified on Claude Code." });
        } else if (!cleanExit || sawError) {
          // Produced output (maybe even a report) but did NOT finish cleanly — flag it
          // instead of recording a confident score off a half-finished run.
          send({ type: "error", msg: "This run hit an error before finishing, so it isn't recorded as a confident result — re-run it to verify." });
        } else {
          send({ type: "done", tokens: lastTokens, costUsd: lastCostUsd, reportNum });
        }
        close();
      });
    },
    cancel() {
      closed = true;
      if (killer) clearTimeout(killer);
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      if (pdfRenderPromise) {
        // Render/mark keeps running after this client disconnects — wait for
        // it to settle before releasing the guard, so a concurrent tracker
        // delete can't race mark-pdf-ready.mjs's still-in-flight write.
        pdfRenderPromise.finally(releaseWriteTokenOnce);
      } else {
        releaseWriteTokenOnce();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
