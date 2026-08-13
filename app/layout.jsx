// Root layout (required by Next.js). Frontend styling (Tailwind etc.) comes later.
export const metadata = {
  title: "MF Tracker API",
  description: "Indian mutual fund NAV data backend",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "system-ui, sans-serif", maxWidth: 720, margin: "3rem auto", padding: "0 1rem" }}>{children}</body>
    </html>
  );
}
