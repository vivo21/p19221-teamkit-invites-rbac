export function EmptyState({ testid, text }: { testid: string; text: string }) {
  return (
    <p data-testid={testid} className="empty-state">
      {text}
    </p>
  );
}
