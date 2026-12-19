// Changelog lines without commit hashes: a hash would point at a commit the public repository
// does not have. Same layout as @changesets/cli/changelog otherwise.

/** @type {import("@changesets/types").ChangelogFunctions} */
module.exports = {
  async getReleaseLine(changeset) {
    const [first, ...rest] = changeset.summary.split("\n").map((line) => line.trimEnd());
    return [`\n- ${first}`, ...rest.map((line) => `  ${line}`)].join("\n");
  },
  async getDependencyReleaseLine(_changesets, dependencies) {
    if (dependencies.length === 0) return "";
    return [
      "\n- Updated dependencies",
      ...dependencies.map((d) => `  - ${d.name}@${d.newVersion}`),
    ].join("\n");
  },
};
