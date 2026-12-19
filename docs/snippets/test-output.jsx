// A runner's output, each line coloured by its mark: ✓ passed, ✗ failed, - skipped.
// <TestOutput>{`✓ categories › create › creates a record
// ✗ categories › create › rejects missing name`}</TestOutput>
export const TestOutput = ({ children }) => {
  const marks = {
    "✓": "test-output-passed",
    "✗": "test-output-failed",
    "-": "test-output-skipped",
  };
  const lines = String(children)
    .replace(/^\n+|\n+$/g, "")
    .split("\n");
  return (
    <pre className="test-output">
      {lines.map((line, index) => {
        const mark = line.trimStart().charAt(0);
        const className = marks[mark];
        return (
          <div key={index}>
            {className ? (
              <>
                <span className={className}>{mark}</span>
                {line.trimStart().slice(1)}
              </>
            ) : (
              line || " "
            )}
          </div>
        );
      })}
    </pre>
  );
};

// An error message as a runner prints it: red, with the error's name in bold.
// Leading spaces are written \x20, which MDX keeps (it trims them from a literal's lines):
// <ErrorOutput>{`FormError: signup form › email: …
// \x20\x20- tried: …`}</ErrorOutput>
export const ErrorOutput = ({ children }) => {
  const lines = String(children)
    .replace(/^\n+|\n+$/g, "")
    .split("\n");
  const [first, ...rest] = lines;
  const name = /^([A-Za-z]*Error)(:?)(.*)$/.exec(first);
  return (
    <pre className="error-output">
      <div>
        {name ? (
          <>
            <span className="error-output-name">
              {name[1]}
              {name[2]}
            </span>
            {name[3]}
          </>
        ) : (
          first
        )}
      </div>
      {rest.map((line, index) => (
        <div key={index}>{line || " "}</div>
      ))}
    </pre>
  );
};
