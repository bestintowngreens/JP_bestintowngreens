interface Section {
  heading: string;
  content: string | string[];
}

interface StaticInfoPageProps {
  title: string;
  lastUpdated?: string;
  intro?: string;
  sections: Section[];
}

export default function StaticInfoPage({ title, lastUpdated, intro, sections }: StaticInfoPageProps) {
  return (
    <div className="mx-auto max-w-2xl px-4 py-10 md:py-12">
      <h1 className="mb-1 font-display text-2xl font-bold text-ink md:text-3xl">{title}</h1>
      {lastUpdated && (
        <p className="mb-6 font-body text-xs text-gray-400">Last updated: {lastUpdated}</p>
      )}
      {intro && (
        <p className="mb-8 font-body text-sm leading-relaxed text-muted">{intro}</p>
      )}

      <div className="space-y-7">
        {sections.map((section, i) => (
          <div key={i}>
            <h2 className="mb-2 font-display text-base font-bold text-ink md:text-lg">
              {i + 1}. {section.heading}
            </h2>
            {Array.isArray(section.content) ? (
              <ul className="list-disc space-y-1.5 pl-5 font-body text-sm leading-relaxed text-muted">
                {section.content.map((item, j) => (
                  <li key={j}>{item}</li>
                ))}
              </ul>
            ) : (
              <p className="whitespace-pre-line font-body text-sm leading-relaxed text-muted">
                {section.content}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
