# Ruleset für `main`

`main.json` setzt `github.rulesets` aus `plan/plan.yaml` um: Änderungen nur per Pull Request
(Squash-Merge), lineare Historie, kein Force-Push, kein Löschen, Pflichtprüfungen.

**Noch nicht angewendet.** Das Ruleset verlangt Prüfungen, die erst nach dem ersten Push der
Workflows existieren. Reihenfolge:

1. Erstes Mal nach `main` bringen (Pull Request aus `agent/p0-foundation` oder einmaliger Push durch
   den Repository-Eigentümer).
2. Prüfen, dass `ci / lint`, `ci / check`, `ci / unit`, `ci / build`, `ci / e2e` und `plan / validate` einmal
   gelaufen sind.
3. Ruleset anlegen (Administratorrechte nötig):

   ```sh
   gh api repos/toeck98/PageFliqqer/rulesets --method POST --input .github/rulesets/main.json
   ```

`ci / e2e` (T-112) ist Teil der Liste; er muss vor dem Anlegen des Rulesets einmal gelaufen sein.
