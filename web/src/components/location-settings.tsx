"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Loader2, MapPin } from "lucide-react";
import { cn } from "@/lib/cn";

export function LocationSettings() {
  const [searchRegions, setSearchRegions] = useState<string>("");
  const [blockRegions, setBlockRegions] = useState<string>("");
  const [alwaysAllowRegions, setAlwaysAllowRegions] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const portalsRes = await fetch("/api/portals");
      
      if (portalsRes.ok) {
        const portals = await portalsRes.json();
        if (Array.isArray(portals.location)) {
          setSearchRegions(portals.location.join(", "));
        }
        if (Array.isArray(portals.block)) {
          setBlockRegions(portals.block.join(", "));
        }
        if (Array.isArray(portals.always_allow)) {
          setAlwaysAllowRegions(portals.always_allow.join(", "));
        }
      }
    } catch {
      setError("Failed to load current location settings.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      // Save search regions
      const regionsArray = searchRegions
        .split(",")
        .map(s => s.trim())
      const blockArray = blockRegions
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);

      const alwaysAllowArray = alwaysAllowRegions
        .split(",")
        .map(s => s.trim())
        .filter(Boolean);
        
      const portalsRes = await fetch("/api/portals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ 
          location: regionsArray,
          block: blockArray,
          always_allow: alwaysAllowArray
        })
      });
      
      if (!portalsRes.ok) {
        setError("Could not save one or more settings.");
      } else {
        setSaved(true);
        setTimeout(() => setSaved(false), 2000);
      }
    } catch {
      setError("Could not save location settings.");
    }
    setSaving(false);
  };

  return (
    <div className="mt-8">
      <label className="mb-2 block text-xs font-semibold uppercase tracking-[0.18em] text-muted">
        Location & Region
      </label>
      <div className="rounded-xl border border-border bg-surface/50 p-4">
        <p className="text-xs leading-relaxed text-faint mb-4">
          Where the scanner should look for roles (<span className="font-mono text-muted">portals.yml</span>). This setting also automatically overrides any default geographic terms in the AI's Google searches.
        </p>

        {loading ? (
          <div className="flex items-center gap-2 text-sm text-muted">
            <Loader2 className="size-4 animate-spin" /> Loading…
          </div>
        ) : (
          <div className="space-y-4">
            <label className="block">
              <span className="block text-sm font-medium text-foreground flex items-center gap-1.5">
                <MapPin className="size-3.5 text-muted" /> Search Regions
              </span>
              <span className="mt-0.5 block text-xs text-faint">Comma-separated regions to scan for (e.g. "India, Remote"). This replaces US/Europe in web queries.</span>
              <input
                type="text"
                value={searchRegions}
                onChange={(e) => setSearchRegions(e.target.value)}
                placeholder="Target countries or regions"
                className="mt-1.5 w-full max-w-sm rounded-md border border-border bg-surface/60 px-3 py-1.5 text-sm outline-none transition-colors focus:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/40"
              />
            </label>

            <label className="block">
              <span className="block text-sm font-medium text-foreground flex items-center gap-1.5">
                <MapPin className="size-3.5 text-muted" /> Block Regions
              </span>
              <span className="mt-0.5 block text-xs text-faint">Comma-separated regions to exclude (e.g. "US, Remote US")</span>
              <input
                type="text"
                value={blockRegions}
                onChange={(e) => setBlockRegions(e.target.value)}
                placeholder="Target countries to block"
                className="mt-1.5 w-full max-w-sm rounded-md border border-border bg-surface/60 px-3 py-1.5 text-sm outline-none transition-colors focus:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/40"
              />
            </label>

            <label className="block">
              <span className="block text-sm font-medium text-foreground flex items-center gap-1.5">
                <MapPin className="size-3.5 text-muted" /> Always Allow Regions
              </span>
              <span className="mt-0.5 block text-xs text-faint">Overrides the block list (e.g. if you block US but always allow your specific city)</span>
              <input
                type="text"
                value={alwaysAllowRegions}
                onChange={(e) => setAlwaysAllowRegions(e.target.value)}
                placeholder="Regions that bypass blocks"
                className="mt-1.5 w-full max-w-sm rounded-md border border-border bg-surface/60 px-3 py-1.5 text-sm outline-none transition-colors focus:border-brand/50 focus-visible:ring-2 focus-visible:ring-brand/40"
              />
            </label>

            {error && <p className="text-xs text-red-500">{error}</p>}
            
            <button
              type="button"
              onClick={save}
              disabled={saving}
              className={cn(
                "mt-2 inline-flex items-center gap-2 rounded-md border border-border bg-surface px-3 py-1.5 text-xs font-medium transition-colors hover:bg-surface-hover",
                "disabled:pointer-events-none disabled:opacity-60",
              )}
            >
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : saved ? <Check className="size-3.5 text-emerald-400" /> : null}
              {saved ? "Saved" : "Save location settings"}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
