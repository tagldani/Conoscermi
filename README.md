# Conoscermi

Diario personale per la conoscenza di sé (PWA). Nessun dato personale deve essere caricato in questo repository pubblico: il diario resta cifrato sul dispositivo.

## Notifiche automatiche (anche ad app chiusa)

Il workflow `.github/workflows/notifiche.yml` gira ogni ora su GitHub Actions ed esegue `scheduler/run.mjs`:

- **Un istante per me**: orari casuali a 150–180 minuti, 08:00–20:00 Europe/Rome. Gli orari del giorno sono calcolati in modo deterministico, quindi ogni esecuzione ottiene gli stessi.
- **Il bello che esiste**: lun–ven alle 07:15 e 18:15. Storie prese da feed italiani (`FEEDS` in `run.mjs`), archiviate in `stories.json` (solo titolo, breve estratto e link alla fonte). Se non c’è una storia nuova, l’invio si salta: nessuna ripetizione.
- Ogni push viene consegnato a OneSignal con `send_after` fino a 30 ore prima, così basta un’esecuzione al giorno e l’orario è preciso anche se il cron di GitHub ritarda. La `idempotency_key` deterministica impedisce i duplicati; il `ttl` fa scadere i richiami non consegnati entro 45 minuti.
- Destinatario: **solo** l’iscrizione indicata nel segreto `ONESIGNAL_SUBSCRIPTION_ID`.
- Preferenze: tag OneSignal `richiami` e `storie` (valore `1` = attivo), impostati dalla pagina `/push/`. Disattivando, i push già pianificati vengono annullati alla successiva esecuzione.
- Nessun contenuto del diario viene mai inviato a OneSignal.

### Segreti richiesti (Settings → Secrets and variables → Actions)

- `ONESIGNAL_API_KEY`: App API key di OneSignal (Settings → Keys & IDs dell’app Conoscermi).
- `ONESIGNAL_SUBSCRIPTION_ID`: ID mostrato nella pagina `/push/` del telefono.
- `SCHEDULE_SALT` (facoltativo): stringa casuale per gli orari.

### Prova manuale

Actions → Notifiche Conoscermi → Run workflow → “prova: tra 3 minuti”, poi chiudi l’app e blocca lo schermo.

### Sviluppo

`npm test` esegue i test. `DRY_RUN=1 NOW=2026-12-09T05:40:00Z ONESIGNAL_API_KEY=x ONESIGNAL_SUBSCRIPTION_ID=<uuid> node scheduler/run.mjs send` simula senza inviare.
