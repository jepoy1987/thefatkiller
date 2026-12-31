type SharingChoices = {
  share_progress: boolean;
  share_nutrition: boolean;
  share_accountability: boolean;
  share_glp1_summary: boolean;
};

/** Match the database's fail-closed behavior for an absent preferences row. */
export function sharingChoices(saved: SharingChoices | null): SharingChoices {
  return {
    share_progress: saved?.share_progress === true,
    share_nutrition: saved?.share_nutrition === true,
    share_accountability: saved?.share_accountability === true,
    share_glp1_summary: saved?.share_glp1_summary === true,
  };
}
