# 0012 — La spec approvata va direttamente all'implementazione

Stato: accettata (2026-12-24), in prova su due spec reali

## Contesto

Fra la spec e il codice c'era sempre un piano dettagliato. Nei piani recenti la parte che ha evitato difetti è la Design Review: in tre piani ha trovato 16 rilievi P1 prima del codice. L'elenco dei task ripete invece i requisiti e anticipa scelte che i modelli attuali fanno bene leggendo il codice; in un piano occupava il 91% di 1,5 milioni di caratteri.

## Decisione

`plan-implement` parte dalla spec approvata. Al lancio verifica la base, ricava le slice in una tabella e chiude la Design Review sul codice reale. La spec porta i requisiti con identificativo, criterio di accettazione e livello di prova, e registra chi l'ha approvata: senza quell'approvazione non si lancia. Al lancio solo l'owner aggiunge, toglie o cambia un requisito, o sceglie un comportamento che la spec lascia aperto.

Se da una spec nascono più piani, la mappa dei contratti dà a ciascuno identificativo e requisiti e nomina un solo responsabile della spec, l'unico che la modifica. Ogni piano registra il lancio in un file proprio. Un requisito condiviso lo chiude il piano nominato dalla mappa; gli altri provano la propria parte.

Il piano separato con `writing-plans` resta per migrazioni di dati, cambi di accesso o autorizzazione, lavori su più repository, oppure su richiesta dell'owner. La procedura ha una sola fonte: `spec-launch.md` in `development-process`.

Dove l'ADR 0010 dice «prima del piano» si legge «prima del lancio»: l'approvazione del modello di comportamento non cambia. L'esecuzione a slice dell'ADR 0008 non cambia.

## Alternative scartate

- **Togliere `writing-plans`.** Scartata: una migrazione o un cambio di autorizzazioni sbagliato costa molto più del piano, e fra repository serve un documento comune.
- **Togliere anche la Design Review.** Scartata: è la parte che trova i difetti.
- **Tenere il piano per tutto.** Scartata: raddoppia i documenti da tenere allineati alla base.

## Misura

Sulle prime due spec: rilievi P0–P2 nella review della PR, giri di correzione, tempo dal lancio alla PR pronta, confrontati con gli ultimi piani dettagliati. Se i difetti di progetto passano dalla Design Review alla review della PR, si allarga l'elenco dei casi che richiedono il piano.
