import type { StudentProps } from '@/types/student';
import type { GameServer } from '@/types/server';
import type { StudentGear } from '@/types/gear';
import type { FormRecord } from '@/lib/db/database';

const RELEASE_INDEX: Record<GameServer, number> = { jp: 0, global: 1, cn: 2 };

export type StudentScanUpgrade = 'unlockMystic' | 'fourthGear';
export type StudentScanAvailabilityData = NonNullable<
  FormRecord['scanObservation']
>['availability'];

type FourthGearState = NonNullable<NonNullable<StudentScanAvailabilityData>['fourthGear']>;

/** A positive tier establishes equipped status. An observed equipped marker may have no readable tier. */
export function resolveFourthGearState(
  observed: FourthGearState | undefined,
  currentTier?: number,
): FourthGearState | undefined {
  if ((currentTier ?? 0) > 0) return 'equipped';
  return observed ?? (currentTier === 0 ? 'empty' : undefined);
}

export function isScanUpgradeReady(
  upgrade: StudentScanUpgrade,
  availability: StudentScanAvailabilityData,
  currentFourthGearTier?: number,
): boolean {
  return upgrade === 'unlockMystic'
    ? availability?.unlockMystic === true
    : resolveFourthGearState(availability?.fourthGear, currentFourthGearTier) === 'available';
}

export function getStudentAvailability(student: Pick<StudentProps, 'IsLimited'>): number {
  return student.IsLimited?.[0] ?? 0;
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
