interface HistoryQuoteProps {
  subject: string | null;
  text: string;
}

/** What went out or came in, as text. */
export function HistoryQuote({ subject, text }: Readonly<HistoryQuoteProps>) {
  return (
    <div className="mt-1.5 rounded-note bg-bg-elevated px-3 py-2.5 text-dense/4.75 wrap-anywhere whitespace-pre-line text-fg-soft">
      {subject === null ? null : <p className="font-semibold text-fg">{subject}</p>}
      {text}
    </div>
  );
}
