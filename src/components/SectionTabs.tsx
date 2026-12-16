import { useId, type ReactNode } from "react";

type SectionTab = {
  id: string;
  label: string;
  content: ReactNode;
};

export function SectionTabs({ label, tabs, selected, onSelect }: {
  label: string;
  tabs: SectionTab[];
  selected: string;
  onSelect: (id: string) => void;
}) {
  const prefix = useId();
  const tabId = (id: string) => `${prefix}-tab-${id}`;
  const panelId = (id: string) => `${prefix}-panel-${id}`;

  return (
    <div className="space-y-5">
      <div role="tablist" aria-label={label} className="flex flex-wrap gap-2 rounded-2xl bg-surface p-2 ring-1 ring-white/10">
        {tabs.map((tab, index) => (
          <button
            key={tab.id}
            id={tabId(tab.id)}
            type="button"
            role="tab"
            aria-selected={selected === tab.id}
            aria-controls={panelId(tab.id)}
            tabIndex={selected === tab.id ? 0 : -1}
            className={`rounded-xl px-3 py-2.5 text-left text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-lavender ${selected === tab.id ? "bg-brand-lavender/20 text-white ring-1 ring-brand-lavender/40" : "text-white/70 hover:bg-white/10 hover:text-white"}`}
            onClick={() => onSelect(tab.id)}
            onKeyDown={(event) => {
              let target: number;
              switch (event.key) {
                case "ArrowLeft": target = (index - 1 + tabs.length) % tabs.length; break;
                case "ArrowRight": target = (index + 1) % tabs.length; break;
                case "Home": target = 0; break;
                case "End": target = tabs.length - 1; break;
                default: return;
              }
              event.preventDefault();
              const next = tabs[target].id;
              onSelect(next);
              event.currentTarget.ownerDocument.getElementById(tabId(next))?.focus();
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {tabs.map((tab) => (
        <div
          key={tab.id}
          id={panelId(tab.id)}
          role="tabpanel"
          aria-labelledby={tabId(tab.id)}
          hidden={selected !== tab.id}
          tabIndex={0}
          className="space-y-5 rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-lavender"
        >
          {tab.content}
        </div>
      ))}
    </div>
  );
}
