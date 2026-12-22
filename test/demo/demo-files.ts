// The demo's file at each step, shared by the recorder (outside VS Code) and the scenario
// (inside it). Two commits by Dana, then an agent's two writes while the file is open.

/** Dana's first version. */
export const FIRST = `def charge(card, amount):
    if amount <= 0:
        raise ValueError("amount must be positive")
    if card.expired:
        raise CardExpired(card)
    receipt = gateway.charge(card, amount)
    log.info("charged %s", amount)
    return receipt
`;

/** Dana's second commit drops the logging: a commit ghost. */
export const COMMITTED = FIRST.replace('    log.info("charged %s", amount)\n', "");

/** The agent adds retries, replacing the single charge. */
export const AGENT_RETRIES = `def charge(card, amount):
    if amount <= 0:
        raise ValueError("amount must be positive")
    if card.expired:
        raise CardExpired(card)
    for attempt in range(3):
        try:
            return gateway.charge(card, amount)
        except GatewayTimeout:
            continue
    raise GatewayTimeout(card)
`;

/**
 * Then it backs off instead of retrying at once (its own line becomes a session ghost) and
 * quietly drops the expired-card check.
 */
export const AGENT_DROPS_CHECK = AGENT_RETRIES.replace(
  "    if card.expired:\n        raise CardExpired(card)\n",
  "",
).replace("            continue\n", "            sleep(2**attempt)\n");

/** The steps the agent writes, in order. */
export const AGENT_STEPS = [AGENT_RETRIES, AGENT_DROPS_CHECK];

/** Files the recorder and the scenario pass signals through, in LINGR_DEMO_SIGNALS. */
export const SIGNAL = { ready: "ready", go: "go", done: "done" } as const;
