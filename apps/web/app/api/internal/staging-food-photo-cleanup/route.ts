import { NextResponse, type NextRequest } from 'next/server';
import { runStagingFoodPhotoCleanup } from '../../../../server/food-photo/staging';
import { logDataFailure } from '../../../../server/observability';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(request: NextRequest) {
  const outcome = await runStagingFoodPhotoCleanup(process.env, request.headers.get('authorization'));
  if (outcome.status === 503) logDataFailure('food_photo_cleanup');
  return NextResponse.json(outcome.body, {
    status: outcome.status,
    headers: { 'Cache-Control': 'no-store' },
  });
}
