import type { AdminSession } from './lib/admin/adminTypes';

declare global {
  namespace App {
    interface Locals {
      adminSession: AdminSession | null;
    }
  }
}
