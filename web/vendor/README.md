# Tredjepartsfiler

| Fil | Version | Licens |
| --- | --- | --- |
| `pdf-lib.esm.min.js` | [pdf-lib](https://github.com/Hopding/pdf-lib) 1.17.1 | MIT |
| `fontkit.umd.min.js` | [@pdf-lib/fontkit](https://github.com/Hopding/fontkit) 1.1.1 | MIT |
| `pdfjs/` | [pdf.js](https://github.com/mozilla/pdf.js) 6.5.438, legacy-udgaven | Apache 2.0 |
| `LiberationSans-Regular.ttf` | [Liberation Sans](https://github.com/liberationfonts/liberation-fonts) | SIL OFL 1.1 |

Filerne er uændrede, bortset fra at henvisninger til source maps er fjernet.
`fontkit` og skrifttypen hentes kun, når teksten har tegn uden for PDF'ens standardskrift, for eksempel Ω.

`pdfjs` hentes kun, når en plantegning er en PDF.
