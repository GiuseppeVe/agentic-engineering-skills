# 0012 — Il plugin distribuisce i punti di ingresso degli hook Git

Stato: accettata (2026-11-30). Aggiorna gli ADR 0001 e 0007 sulla collocazione degli hook Git.

## Contesto

Gli hook di sessione sono distribuiti dal plugin. Gli hook Git nei repository ripetono l'installazione e il passaggio di argomenti ai controlli locali.

## Decisione

Il plugin distribuisce `pre-commit`, `pre-push` e il setup di `core.hooksPath`. Git invoca gli stessi punti di ingresso da terminale, IDE e agenti. Il repository configura il proprio driver, che decide quali controlli eseguire. I comandi dei gate, le selezioni di prodotto e la configurazione delle macchine restano nel repository e nella factory.

Il preflight dei repository adottanti verifica il percorso del plugin e il driver. I worktree condividono la configurazione Git locale.

## Alternative scartate

- Wrapper Git versionati in ogni repository. Avrebbero protetto anche dal caso di plugin assente, al costo di mantenere punti di ingresso duplicati. Con il collegamento diretto, la disponibilità ? verificata nel preflight e le protezioni di merge restano sul server.

## Misura

Un solo set di punti di ingresso nel plugin. Il test esegue commit e push reali in repository temporanei, anche da un worktree, e verifica la propagazione degli argomenti e dello standard input.
