import type { Team } from './team.js';

export interface User {
  id: string;
  email: string;
  team?: Team;
}
