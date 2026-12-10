# Notizen

Ein eigener Tab für freie Notizen in LearnHarness, ähnlich GoodNotes:

- **Liste mit Suche** links, Notiz rechts (schmale Fenster/iPad hochkant: Liste oder Notiz).
- **Text**: Titel und ein Textfeld zum Tippen (Laptop).
- **Handschrift**: Seiten im A4-Format mit Stift (druckempfindlich mit Apple Pencil), Textmarker,
  Radierer (ganze Striche), 4 Farben, 3 Stärken, Rückgängig/Wiederholen, liniert/kariert/blanko,
  beliebig viele Seiten.
- **Große Schreibfläche**: Knopf rechts in der Werkzeugleiste blendet Liste und Textfeld aus und geht in den Vollbildmodus.
- **iPad**: Der Stift schreibt, der Finger scrollt (Handballen-Schutz). Mit dem Hand-Knopf kann
  auch der Finger zeichnen.
- **Speichern** automatisch nach jeder Änderung, eine JSON-Datei pro Notiz in
  `<Lerndaten>/plugins/notes/data/notes/`. Gelöschte Notizen landen in `data/trash/`.
- Desktop-App und iPad (Browser-Modus) nutzen denselben Server und sehen dieselben Notizen;
  Änderungen erscheinen live auf dem anderen Gerät. Speichern zwei Geräte gleichzeitig,
  bleibt die eigene Version als „Konflikt-Kopie“ erhalten.

## Bauen und installieren

```sh
npm run sdk && npm ci && npm run build
```

Dann `dist/` nach `<Plugin-Ordner>/notes/dist/` kopieren (Pfad unter Settings → Community plugins),
Liste aktualisieren und „Notizen“ aktivieren. Danach steht „Notizen“ in der Seitenleiste.
