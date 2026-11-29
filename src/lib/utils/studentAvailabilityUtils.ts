import type { StudentProps } from '@/types/student';
import type { GameServer } from '@/types/server';
import type { StudentGear } from '@/types/gear';
import type { FormRecord } from '@/lib/db/database';

const RELEASE_INDEX: Record<GameServer, number> = { jp: 0, global: 1, cn: 2 };

export type StudentScanUpgrade = 'unlockMystic' | 'fourthGear';
export type StudentScanAvailabilityData = NonNullable<
  FormRecord['scanObservation']
>['availability'];

export function isScanUpgradeReady(
  upgrade: StudentScanUpgrade,
  availability: StudentScanAvailabilityData,
  currentFourthGearTier?: number,
): boolean {
  return upgrade === 'unlockMystic'
    ? availability?.unlockMystic === true
    : availability?.fourthGear === 'available' && !currentFourthGearTier;
}

/** Missing release metadata does not establish that a student is unavailable. */
export function isUpcomingOnServer(
  student: Pick<StudentProps, 'IsReleased'>,
  server: GameServer,
): boolean {
  return student.IsReleased?.[RELEASE_INDEX[server]] === false;
}

export function isUniqueItemUpcomingOnServer(gear: StudentGear | undefined, server: GameServer) {
  const released = gear?.Released?.[RELEASE_INDEX[server]];
  return released === false || released === 0;
}
