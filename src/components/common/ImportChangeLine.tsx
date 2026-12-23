import React from 'react';

const SHOWN_LENGTH = 60;

/** Two long texts cut to the same window, around the first place where they differ, so the change itself is seen */
export function changedParts(from: string, to: string): [string, string] {
  if (from.length <= SHOWN_LENGTH && to.length <= SHOWN_LENGTH) return [from, to];
  let same = 0;
  while (same < from.length && from[same] === to[same]) same++;
  const start = from === '' ? 0 : Math.max(0, same - SHOWN_LENGTH / 3);
  const cut = (text: string) => `${start > 0 ? '…' : ''}${text.slice(start, start + SHOWN_LENGTH)}${text.length > start + SHOWN_LENGTH ? '…' : ''}`;
  return [cut(from), cut(to)];
}

interface ImportChangeLineProps {
  label: string;
  /** null: the value of a new record, which has no «از» */
  from: string | null;
  to: string;
  className?: string;
}

/** v12 full review, package 5: one change of an Excel preview, «رنگ: از قرمز به آبی» */
export const ImportChangeLine: React.FC<ImportChangeLineProps> = ({ label, from, to, className = 'text-slate-700' }) => {
  const [shownFrom, shownTo] = changedParts(from ?? '', to);
  return (
    <li className={`text-xs leading-relaxed ${className}`}>
      <span className="text-slate-500">{label}: </span>
      {from !== null && <>از <bdi className="line-through decoration-slate-400" title={from}>{shownFrom}</bdi> به </>}
      <bdi className="font-bold" title={to}>{shownTo}</bdi>
    </li>
  );
};
