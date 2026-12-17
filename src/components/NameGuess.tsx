// The mark on a Java library that only its file name identified. A Gradle or Ant build
// writes no Maven descriptor, so the group is not in the file: it is the one usually
// published for that artifact, or unknown. Said where the library is shown, so nobody
// reads a guess as a fact.

const WITH_GROUP =
  'This Java archive has no Maven descriptor (Gradle and Ant write none), so the artifact and the version come from its file name and the group is the usual one for that artifact. Check that it is the library you expect: another project can publish the same name and version under another group.';
const WITHOUT_GROUP =
  'This Java archive has no Maven descriptor, so only the artifact and the version in its file name are known. Without the group it is not checked for vulnerabilities.';

export function NameGuess({ grouped }: { grouped: boolean }) {
  return grouped
    ? <span className="label label-attention" title={WITH_GROUP}>Matched by file name</span>
    : <span className="label" title={WITHOUT_GROUP}>Group unknown</span>;
}
