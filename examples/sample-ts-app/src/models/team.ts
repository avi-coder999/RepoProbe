import type { User } from './user.js';

export interface Team {
  id: string;
  members: User[];
}
