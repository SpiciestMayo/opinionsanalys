# Opinionsläget

Svensk väljaropinion inför riksdagsvalen 2018, 2022, 2026 och 2030. Sajten jämför partier, block och mandat samt redovisar institutens mätningar, huseffekter och avvikelser från valresultat.

## Kör lokalt

```sh
python -m http.server 8000 --directory site
```

Öppna [localhost:8000](http://localhost:8000). Den incheckade datasnapshoten kan användas direkt.

## Hämta nya mätningar

```sh
python -m pip install -r scripts/requirements.txt
python scripts/import_polls.py
```

Importen läser de fyra svenska Wikipedia-artiklarna om opinionsundersökningar. Den sparar ursprunglig mätperiod, datumbas och källänk tillsammans med varje mätning. Om någon källa inte går att läsa misslyckas importen och den tidigare filen bevaras. För historisk analys används Valmyndighetens fastställda resultat där de finns. Se källhänvisningar och modellbeskrivning på sajten.

## Publicera på GitHub Pages

Välj **Settings → Pages → Build and deployment → Source → GitHub Actions**. Kör sedan arbetsflödet **Uppdatera opinionsdata och publicera** under **Actions**. Det hämtar aktuell data och publicerar innehållet i `site/` på [projektets GitHub Pages-adress](https://spiciestmayo.github.io/opinionsanalys/). Flödet körs även vid push till `main` och dagligen.

[GitHub Pages är tillgängligt utan kostnad för publika repon](https://docs.github.com/en/pages/getting-started-with-github-pages/configuring-a-publishing-source-for-your-github-pages-site).
