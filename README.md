# Fotodokumentation

Webapp, der samler billeder og beskrivelser i en PDF med forside, overskrifter og kommentarfelter.

Alt sker i browseren. Billederne sendes ikke nogen steder hen, og der er ingen server at drive.

## Brug

1. Tryk **Ny rapport**. Der kan ligge lige så mange rapporter på enheden, som der er plads til.
2. Tag billeder med kameraknappen, eller vælg dem fra fotobiblioteket. På computer kan filer trækkes ind på siden.
3. Skriv beskrivelser, og del rapporten op med overskrifter. Flyt med pilene eller ved at trække i håndtaget.
4. Tryk på et billede for at dreje det eller sætte pil, ring, streg, tekst eller en dækkende firkant på.
5. Tryk **Lav PDF**. På telefon og tablet kan filen deles direkte. På computer hentes den med det samme.

Under **Forside og PDF** vælges sted, kunde, sagsnummer, antal billeder pr. side, og om dato, tid og GPS-position fra billederne skal med.

Markeringer ændrer ikke det gemte billede og kan altid fortrydes. **Skjul** dækker derfor kun i PDF'en. Originalen ligger stadig i appen og i sikkerhedskopien.

### Sikkerhedskopi

Rapporterne ligger kun på enheden. Safari kan slette data fra sider, der ikke har været åbnet i en uge, medmindre appen ligger på hjemmeskærmen (Del og "Føj til hjemmeskærm"). Gem derfor en kopi jævnligt. Kopien er en ZIP-fil med billederne og kan indlæses igen på enhver enhed.

Efter første besøg virker appen uden net.

## Udgivelse

Workflowet `.github/workflows/pages.yml` udgiver mappen `web/` på GitHub Pages, når `main` ændres. Første gang skal Pages slås til under **Settings → Pages → Source: GitHub Actions**.

Mappen kan også lægges på en hvilken som helst anden statisk webserver med HTTPS. Offline brug kræver, at `VERSION` i `web/sw.js` får en ny værdi ved hver udgivelse, som workflowet gør. Nye filer skal også tilføjes i `FILES` samme sted.

## Udvikling

Der er intet byggetrin og ingen pakker at installere.

```bash
python3 -m http.server 8000 --directory web
```

Åbn derefter http://localhost:8000.

| Fil | Indhold |
| --- | --- |
| `web/app.js` | Oversigt, rapport, rækkefølge og import |
| `web/editor.js` | Markeringer på billeder |
| `web/images.js` | Drejning, skalering og tegning af markeringer |
| `web/exif.js` | Tid og position fra billedfilen |
| `web/store.js` | Rapporter i IndexedDB |
| `web/backup.js` | Sikkerhedskopi som ZIP |
| `web/pdf.js` | PDF-layout |
| `web/sw.js` | Offline brug |
| `web/logo.png` | Logo på forside og i sidehoved |

`billeder/` indeholder eksempelbilleder og udgives ikke.

## Licens

MIT, se [LICENSE](LICENSE). Tredjepartsfiler står i [web/vendor/README.md](web/vendor/README.md).
