// Never interpolate a user-supplied container or database name in fixture cleanup.
const release = process.env.FAMILY_STAGE19 === '1';
export const staging = release || process.env.FAMILY_STAGE18 === '1';
if (staging && process.env.API_URL !== 'http://127.0.0.1:55321')
  throw new Error('The test stage requires its own local Supabase URL');
if (!staging && process.env.API_URL === 'http://127.0.0.1:55321')
  throw new Error('Set FAMILY_STAGE18=1 to select the test stack');
export const dbContainer = release
  ? 'supabase_db_family-stage19'
  : staging
    ? 'supabase_db_family-stage18'
    : 'supabase_db_family-space';
