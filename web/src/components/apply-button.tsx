"use client";

import { useEffect, useState, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import { Send, Lock, Loader2 } from "lucide-react";
import { useJobs } from "@/components/jobs/job-store";
import { useApply } from "@/components/apply/apply-provider";

export function ApplyButton({ n, url, company, pdfReady }: { n: string; url?: string; company: string; pdfReady: boolean }) {
  const router = useRouter();
  const { jobs, startJob } = useJobs();
  const apply = useApply();
  const [autoApplying, setAutoApplying] = useState(false);
  const [selectedUrl, setSelectedUrl] = useState<string | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  const [manualUrl, setManualUrl] = useState("");
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    }
    if (showMenu) document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, [showMenu]);

  const pdfJob = useMemo(
    () => jobs.filter((j) => j.kind === "pdf" && j.input === n).sort((a, b) => b.startedAt - a.startedAt)[0],
    [jobs, n],
  );
  const pdfJobDone = pdfJob?.status === "done";
  const pdfJobRunning = pdfJob?.status === "running";
  
  const hasUrl = !!url && /^https?:\/\//i.test(url);
  const ready = (pdfReady || pdfJobDone) && hasUrl;

  // Auto-transition to /apply once the PDF generation completes
  useEffect(() => {
    if (autoApplying && pdfJobDone) {
      setAutoApplying(false);
      apply.open(selectedUrl || url!, { prefill: true, company });
      router.push("/apply");
    }
  }, [autoApplying, pdfJobDone, url, company, apply, router, selectedUrl]);

  const handleAuto = () => {
    setShowMenu(false);
    setSelectedUrl(null);
    if (!ready) {
      setAutoApplying(true);
      startJob({ title: `CV PDF · ${company}`, subtitle: "tailored for this role", kind: "pdf", input: n, page: `/pipeline/${n}` });
    } else {
      apply.open(url!, { prefill: true, company });
      router.push("/apply");
    }
  };

  const handleManual = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualUrl.trim()) return;
    setShowMenu(false);
    setSelectedUrl(manualUrl.trim());
    if (!pdfReady && !pdfJobDone) {
      setAutoApplying(true);
      startJob({ title: `CV PDF · ${company}`, subtitle: "tailored for this role", kind: "pdf", input: n, page: `/pipeline/${n}` });
    } else {
      apply.open(manualUrl.trim(), { prefill: true, company });
      router.push("/apply");
    }
  };

  if (!hasUrl) {
    return (
      <button
        type="button"
        disabled
        title="No application URL on this report"
        className="inline-flex cursor-not-allowed items-center justify-center gap-1.5 rounded-full border border-border bg-surface/40 px-3.5 py-1 text-xs font-medium text-faint max-sm:min-h-[44px]"
      >
        <Lock className="size-3.5" /> Apply
      </button>
    );
  }

  if (autoApplying || (pdfJobRunning && !pdfReady && !pdfJobDone)) {
    return (
      <button
        type="button"
        disabled
        title="Generating your tailored CV..."
        className="inline-flex cursor-wait items-center justify-center gap-1.5 rounded-full border border-brand/40 bg-brand-soft px-3.5 py-1 text-xs font-medium text-brand max-sm:min-h-[44px]"
      >
        <Loader2 className="size-3.5 animate-spin" /> Generating CV…
      </button>
    );
  }

  return (
    <div className="relative inline-block" ref={menuRef}>
      <button
        type="button"
        onClick={() => setShowMenu(!showMenu)}
        className="inline-flex items-center justify-center gap-1.5 rounded-full bg-brand px-3.5 py-1 text-xs font-medium text-brand-foreground shadow-sm transition-colors hover:bg-brand-200 max-sm:min-h-[44px]"
        title={ready ? "Apply — opens the form pre-filled, you review and submit yourself" : "Generates tailored CV, then opens the pre-filled application"}
      >
        <Send className="size-3.5" /> Apply
      </button>

      {showMenu && (
        <div className="absolute right-0 top-full mt-2 w-64 z-[100] rounded-xl border border-border bg-surface p-3 shadow-xl origin-top-right">
          <h4 className="text-xs font-semibold text-muted mb-2 uppercase tracking-wider">How to apply?</h4>
          
          <button 
            onClick={handleAuto}
            className="w-full text-left rounded-md px-3 py-2 text-sm hover:bg-surface-hover font-medium transition-colors"
          >
            AI Auto-Navigate
            <p className="text-xs text-faint font-normal mt-0.5">Start from the job posting and find the form</p>
          </button>
          
          <div className="my-2 border-t border-border" />
          
          <form onSubmit={handleManual} className="flex flex-col gap-2">
            <span className="text-xs font-medium text-foreground px-1">Direct Form Link</span>
            <div className="flex gap-2">
              <input 
                autoFocus
                value={manualUrl} 
                onChange={e => setManualUrl(e.target.value)} 
                placeholder="https://..." 
                className="flex-1 min-w-0 rounded-md border border-border bg-transparent px-2.5 py-1.5 text-xs focus:border-brand outline-none" 
              />
              <button 
                type="submit" 
                disabled={!manualUrl.trim()}
                className="shrink-0 rounded-md bg-brand px-3 py-1.5 text-xs font-medium text-brand-foreground disabled:opacity-50"
              >
                Go
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
