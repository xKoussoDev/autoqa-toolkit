# Offline report demo

[Open the sample HTML report](report.html) locally, or inspect its [JSON counterpart](report.json). The three checks are synthetic: one passed HTTP check and two failed link/resource checks. `url-1` through `url-3` are aliases, not real destinations. No target was scanned to create these files, and no private evidence is included.

To regenerate both files with the current reporter:

```sh
npm run build
node examples/generate-offline-report.mjs
```

Run the commands from the repository root. The generator reads [summary.json](summary.json) and writes only `report.html` and `report.json` in this directory. It uses no browser or network. The CLI `scan` command remains unavailable.
