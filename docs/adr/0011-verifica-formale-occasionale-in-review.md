# 0011 — Verifica formale occasionale in review

Stato: accettata (2026-11-28)

## Contesto

La prova su un flusso reale ha richiesto 20–35 minuti di agente per giro. Dieci segnalazioni su undici riguardavano coincidenze che un utente non produceva. L'ADR 0009 consente già skill locali per gli invarianti di prodotto.

## Decisione

Il prodotto conserva un inventario dei domini verificabili. Un filtro meccanico legge l'inventario e il diff della bozza prima della review indipendente. Quando il filtro trova modifiche pertinenti, un verificatore separato controlla le regole di integrità applicando il [protocollo del plugin](../../plugins/agentic-engineering-skills/skills/development-process/references/formal-verification.md). L'inventario dei confini è ammesso nei repository di prodotto insieme alle skill locali previste dall'ADR 0009.

## Alternative scartate

La verifica su ogni PR costa un giro anche quando il diff non cambia il meccanismo. Il filtro basato sul giudizio di un agente richiede tempo anche per scartare modifiche estranee al dominio.

## Misura

Registrare i minuti per giro e i difetti raggiungibili. Dopo due giri consecutivi oltre 25 minuti senza difetti reali, il verificatore propone all'owner di passare da verifica permanente a una tantum.
