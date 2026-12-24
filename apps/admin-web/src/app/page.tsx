const SECTIONS = [
  {
    title: "Finance Tracker",
    detail:
      "Live P&L from payments/ledger plus editable cost assumptions and a what-if simulator (LLD §2). All figures live in the DB — never in code.",
    phase: "Phase 1",
  },
  {
    title: "Rate cards & payment config",
    detail:
      "Versioned per-city rate cards and city_payment_configs (rider fee slabs, commission %). The sole control point for charging rates (ADR-9).",
    phase: "Phase 1",
  },
  {
    title: "Driver approvals",
    detail: "KYC/vehicle approval queue for the guided driver onboarding flow.",
    phase: "Phase 1",
  },
  {
    title: "Live operations",
    detail: "Live map, disputes (negotiation transcript + trip track), basic analytics.",
    phase: "Phase 1",
  },
] as const;

export default function HomePage() {
  const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3000/api/v1";
  return (
    <main style={{ maxWidth: 880, margin: "0 auto", padding: "2.5rem 1.25rem" }}>
      <h1 style={{ fontSize: "2rem", margin: "0 0 0.5rem" }}>E-Go Admin</h1>
      <p style={{ color: "#4b5563", marginTop: 0 }}>
        Phase 0 shell. API base: <code>{apiBase}</code> — features below land in Phase 1 (Pilot MVP).
      </p>
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(260px, 1fr))",
          gap: "1rem",
          marginTop: "1.5rem",
        }}
      >
        {SECTIONS.map((s) => (
          <section
            key={s.title}
            style={{
              background: "#ffffff",
              border: "1px solid #e5e7eb",
              borderRadius: 12,
              padding: "1.25rem",
            }}
          >
            <h2 style={{ fontSize: "1.1rem", margin: "0 0 0.5rem" }}>{s.title}</h2>
            <p style={{ color: "#4b5563", margin: "0 0 0.75rem", lineHeight: 1.5 }}>{s.detail}</p>
            <span
              style={{
                fontSize: "0.8rem",
                fontWeight: 600,
                color: "#065f46",
                background: "#d1fae5",
                borderRadius: 999,
                padding: "0.2rem 0.6rem",
              }}
            >
              {s.phase}
            </span>
          </section>
        ))}
      </div>
    </main>
  );
}
