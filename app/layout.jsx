// Root layout (required by Next.js). Frontend styling (Tailwind etc.) comes later.
export const metadata = {
  title: "MF Tracker — Indian Mutual Fund NAVs",
  description: "Indian mutual fund NAV data: search a scheme, view history and returns.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, background: "#18181b" }}>{children}</body>
    </html>
  );
}
