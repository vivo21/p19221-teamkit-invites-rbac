"use client";

export function Toast({ testid, text }: { testid: string; text: string }) {
  return (
    <div data-testid={testid} role="status" className="toast">
      {text}
    </div>
  );
}
