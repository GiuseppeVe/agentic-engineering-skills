# 0013 — Il comportamento si approva su diagrammi piccoli, uno per argomento

Stato: accettata (2027-01-02)

## Contesto

L'ADR 0010 chiede un diagramma che mostri ogni transizione rilevante, anche oltre il numero di frecce consigliato. Su un flusso reale il risultato aveva 10 stati e 28 frecce: completo, ma lento da valutare per chi deve approvarlo.

## Decisione

`statechart` divide il diagramma in argomenti. Ogni argomento risponde a una domanda che l'owner può accettare o respingere, ha al massimo 6 stati e 8 frecce e può avere rami e ritorni. I colori delle frecce sono fissi in tutti i progetti: utente, agente, automatico, errore o interruzione.

Il modello resta unico. Il comando fallisce se una transizione del diagramma completo non compare in nessun argomento, così la divisione non nasconde nulla. Il diagramma completo resta come allegato tecnico.

Cambia solo la forma del diagramma dell'ADR 0010. Obbligo del modello, approvazione e verifica sul codice restano invariati. I modelli già approvati valgono finché non cambiano.

## Alternative scartate

- **Un modello separato per ogni argomento.** Scartata: le regole fra argomenti diversi non sarebbero più verificate.
- **Un solo diagramma con meno frecce.** Scartata: nasconderebbe transizioni a chi approva.
- **Solo un'indicazione nella skill, senza controllo.** Scartata: una transizione dimenticata non si vedrebbe.

## Misura

Argomenti corretti dall'owner prima dell'approvazione e transizioni scoperte dopo, confrontati con i modelli approvati su un diagramma unico.
