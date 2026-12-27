import Link from "next/link";

// 入口页只列两个示例租户，真实项目由登录后的会话决定进哪个团队。
export default function HomePage() {
  return (
    <main data-testid="home">
      <h1>teamkit</h1>
      <ul>
        <li><Link href="/teams/acme">acme</Link></li>
        <li><Link href="/teams/northwind">northwind</Link></li>
      </ul>
    </main>
  );
}
