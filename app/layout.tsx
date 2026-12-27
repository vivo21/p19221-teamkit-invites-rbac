import type { ReactNode } from "react";

export const metadata = { title: "teamkit 团队管理" };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh">
      <body>{children}</body>
    </html>
  );
}
