// The QA walkthrough's six parts, in order. <WalkthroughParts part={2} /> goes at the top of a
// part, <WalkthroughNext part={2} /> at its end.
const parts = [
  { href: "/qa-walkthrough", title: "Setup and the API", icon: "route" },
  { href: "/qa-walkthrough/actions-and-suites", title: "Actions and suites", icon: "zap" },
  { href: "/qa-walkthrough/whole-page", title: "A whole page", icon: "file-text" },
  { href: "/qa-walkthrough/runs-and-failures", title: "Runs and failures", icon: "activity" },
  {
    href: "/qa-walkthrough/own-tests-and-web",
    title: "Own tests, permissions and web pages",
    icon: "users",
  },
  {
    href: "/qa-walkthrough/customers-and-app",
    title: "The customers and their app",
    icon: "smartphone",
  },
];

export const WalkthroughParts = ({ part }) => (
  <nav className="walkthrough-parts" aria-label="QA walkthrough parts">
    <span className="walkthrough-parts-label">
      Part {part} of {parts.length}
    </span>
    <div className="walkthrough-parts-links">
      {parts.map((p, index) => (
        <a
          key={p.href}
          href={p.href}
          title={p.title}
          aria-current={index + 1 === part ? "page" : undefined}
          className={index + 1 < part ? "walkthrough-parts-done" : undefined}
        >
          {index + 1}
        </a>
      ))}
    </div>
  </nav>
);

export const WalkthroughNext = ({ part }) => {
  const previous = parts[part - 2];
  const next = parts[part];
  return (
    <Columns cols={2}>
      {previous ? (
        <Card title={`Previous: ${previous.title}`} icon="arrow-left" href={previous.href}>
          Part {part - 1} of {parts.length}
        </Card>
      ) : (
        <Card title="Getting started" icon="arrow-left" href="/getting-started">
          The ten-minute version
        </Card>
      )}
      {next ? (
        <Card title={`Next: ${next.title}`} icon="arrow-right" href={next.href}>
          Part {part + 1} of {parts.length}
        </Card>
      ) : (
        <Card title="Cheat sheet" icon="arrow-right" href="/cheat-sheet">
          Every term and option used here
        </Card>
      )}
    </Columns>
  );
};
