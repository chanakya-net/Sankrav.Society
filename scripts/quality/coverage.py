"""Combine line, method and branch hits from all Coverlet MTP test projects."""
import json
import sys
from pathlib import Path

metrics = {"Lines": {}, "Branches": {}, "Methods": {}}
reports = list(Path(sys.argv[1]).rglob("*.json"))
if len(reports) != len(list(Path("tests").rglob("*.Tests.csproj"))):
    sys.exit(f"Expected one coverage report per test project, found {len(reports)}")

for report in reports:
    for assembly, files in json.loads(report.read_text()).items():
        for path, classes in files.items():
            for name, methods in classes.items():
                for signature, method in methods.items():
                    key = (assembly, path, name, signature)
                    for line, count in method["Lines"].items():
                        location = (assembly, path, line)
                        metrics["Lines"][location] = metrics["Lines"].get(location, False) or count > 0
                        metrics["Methods"][key] = metrics["Methods"].get(key, False) or count > 0
                    for branch in method["Branches"]:
                        arm = (*key, branch["Offset"], branch["Path"], branch["Ordinal"])
                        metrics["Branches"][arm] = metrics["Branches"].get(arm, False) or branch["Hits"] > 0

failed = False
for label, hits in metrics.items():
    rate = sum(hits.values()) / len(hits) if hits else 0
    print(f"{label} {rate:.2%} ({sum(hits.values())}/{len(hits)})")
    failed |= rate < 0.94
sys.exit(int(failed))
