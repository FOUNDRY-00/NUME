/** Public API of the voting module (module-boundary rule). */
export { createVotingService, parseVoteValue } from './service.js';
export type { VotingService, VoteTarget, VoteValue } from "./service.js";
