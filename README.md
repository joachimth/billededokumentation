# Fotodokumentation

Webapp, der samler billeder og beskrivelser i en PDF med forside, fire billeder pr. side og kommentarfelter, der kan rettes bagefter.

Alt sker i browseren. Billederne sendes ikke nogen steder hen, og der er ingen server at drive.

## Brug

1. Tilføj billeder fra fotobiblioteket, kameraet eller ved at trække filer ind på siden.
2. Skriv beskrivelser, og flyt billederne med pilene eller ved at trække i håndtaget.
3. Tryk **Lav PDF**. På telefon og tablet kan filen deles direkte. På computer hentes den med det samme.

Kladden gemmes på enheden, indtil du trykker **Ryd alle**. På iPhone og iPad kan appen lægges på hjemmeskærmen via Del og "Føj til hjemmeskærm". Efter første besøg virker den uden net.

## Udgivelse

Workflowet `.github/workflows/pages.yml` udgiver mappen `web/` på GitHub Pages, når `main` ændres. Første gang skal Pages slås til under **Settings → Pages → Source: GitHub Actions**.

Mappen kan også lægges på en hvilken som helst anden statisk webserver med HTTPS. Offline brug kræver, at `VERSION` i `web/sw.js` får en ny værdi ved hver udgivelse, som workflowet gør.

## Udvikling

Der er intet byggetrin og ingen pakker at installere.

```bash
python3 -m http.server 8000 --directory web
```

Åbn derefter http://localhost:8000.

| Fil | Indhold |
| --- | --- |
| `web/app.js` | Brugerflade, rækkefølge og import |
| `web/images.js` | Rotation, skalering og komprimering |
| `web/store.js` | Kladde i IndexedDB |
| `web/pdf.js` | PDF-layout |
| `web/sw.js` | Offline brug |
| `web/logo.png` | Logo på forside og i sidehoved |

`billeder/` indeholder eksempelbilleder og udgives ikke.

## Licens

MIT, se [LICENSE](LICENSE). Tredjepartsfiler står i [web/vendor/README.md](web/vendor/README.md).
