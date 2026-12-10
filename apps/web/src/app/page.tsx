export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
      <p className="mb-4 text-sm font-semibold uppercase tracking-[0.2em] text-indigo-700">
        ViralLens
      </p>
      <h1 className="max-w-3xl text-4xl font-semibold tracking-tight sm:text-6xl">
        Answers you can trace back to your documents.
      </h1>
      <p className="mt-6 max-w-2xl text-lg leading-8 text-slate-600">
        Your private document workspace is being prepared. Authentication is
        available through the API at{" "}
        <code>{process.env.NEXT_PUBLIC_API_URL ?? "localhost:3002"}</code>.
      </p>
    </main>
  );
}
