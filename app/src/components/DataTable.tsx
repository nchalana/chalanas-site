import type { ReactNode } from "react";

export interface Column<T> { key: string; label: string; render: (row: T) => ReactNode; className?: string }

export default function DataTable<T extends { id: string }>({ rows, columns, onOpen, empty }: { rows: T[]; columns: Column<T>[]; onOpen: (row: T) => void; empty: ReactNode }) {
  return (
    <div className="overflow-x-auto p-1.5 clay">
      {rows.length ? (
        <table className="w-full border-collapse">
          <thead>
            <tr>{columns.map((c) => <th key={c.key} scope="col" className="border-b border-line px-3.5 py-3 text-left text-[13px] font-semibold whitespace-nowrap text-slate">{c.label}</th>)}</tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} tabIndex={0} onClick={() => onOpen(r)} onKeyDown={(e) => { if (e.key === "Enter") onOpen(r); }}
                className="cursor-pointer transition-colors hover:bg-paper focus-visible:bg-paper [&>td:first-child]:rounded-l-[14px] [&>td:last-child]:rounded-r-[14px]">
                {columns.map((c) => <td key={c.key} className={`max-w-[260px] truncate border-b border-[#E6E9F3] px-3.5 py-3 whitespace-nowrap ${c.className ?? ""}`}>{c.render(r)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      ) : empty}
    </div>
  );
}

export function Toolbar({ children, meta }: { children: ReactNode; meta?: ReactNode }) {
  return (
    <div className="mb-3.5 flex flex-wrap items-center gap-2.5">
      {children}
      {meta && <span className="w-full text-sm text-slate sm:ml-auto sm:w-auto">{meta}</span>}
    </div>
  );
}

export const toolInput = "h-11 rounded-[16px] border-0 pressed px-3.5 focus:shadow-[var(--shadow-press),0_0_0_3px_rgb(58_72_166/0.25)]";
