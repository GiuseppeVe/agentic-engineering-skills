# 0012 — La spec approvata va direttamente all'implementazione

Stato: accettata (2026-12-24), in prova su due spec reali

## Contesto

Fra la spec e il codice c'era sempre un piano dettagliato. Nei piani recenti la parte che ha evitato difetti è la Design Review: in tre piani ha trovato 16 rilievi P1 prima del codice. L'elenco dei task ripete invece i requisiti e anticipa scelte che i modelli attuali fanno bene leggendo il codice; in un piano occupava il 91% di 1,5 milioni di caratteri. Anche il template della spec era diventato lungo quanto un piano.

## Decisione

La spec è l'unico documento fra l'accordo e il codice. `writing-plans` è rimossa.

- **Una spec per ogni unità che si implementa e si unisce da sola.** Un design largo produce più spec, gli ADR e una mappa dei contratti. Ogni spec ha un thread `spec-implement`.
- **Spec leggera.** Dice che cosa deve essere vero alla fine e perché: requisiti con identificativo, criterio di accettazione e prova minima, decisioni, fuori perimetro, domande aperte. Niente elenchi di task, file o comandi.
- **Lancio in quattro passi.** Approvazione registrata, base verificata, tabella delle slice, Design Review chiusa sul codice reale. La procedura ha una sola fonte: `spec-launch.md` in `development-process`. Al lancio solo l'owner aggiunge, toglie o cambia un requisito.
- **Conflitti gestiti dal master.** Per ogni file o contratto condiviso la mappa nomina la spec che lo ha in carico. I thread segnalano il conflitto al master, che esegue `coordinating-implementation-specs`: decide, fa applicare la modifica al thread di quella spec, aggiorna la mappa e avvisa gli altri.

Da `writing-plans` passano alla spec o al lancio: il criterio di accettazione e la prova per requisito, il rischio e i confini delle slice, i due capi di ogni contratto, la base verificata e la Design Review. Per migrazioni, cambi di accesso e lavori su più repository la spec aggiunge requisiti sull'ordine dei passi, sul ritorno indietro e sulla prova sul bersaglio reale.

I nomi seguono la decisione: `plan-implement` diventa `spec-implement`, `coordinating-implementation-plans` diventa `coordinating-implementation-specs`. Nei JSON di mandato e manifest restano le chiavi `plan` e `plans`, lette dai controlli dei repository di prodotto: contengono l'identificativo della spec.

Dove l'ADR 0010 dice «prima del piano» si legge «prima del lancio»: l'approvazione del modello di comportamento non cambia. L'esecuzione a slice dell'ADR 0008 non cambia.

## Alternative scartate

- **Tenere `writing-plans` per migrazioni, accessi e più repository.** Scartata: due percorsi da mantenere, e quei casi si coprono con requisiti espliciti nella spec.
- **Più piani dalla stessa spec.** Scartata: servivano regole su requisiti condivisi, file di lancio separati e responsabile della spec. Una spec per unità le rende inutili.
- **Togliere anche la Design Review.** Scartata: è la parte che trova i difetti.

## Misura

Sulle prime due spec: rilievi P0–P2 nella review della PR, giri di correzione, tempo dal lancio alla PR pronta, confrontati con gli ultimi piani dettagliati. Se i difetti di progetto passano dalla Design Review alla review della PR, si rafforza il lancio.
