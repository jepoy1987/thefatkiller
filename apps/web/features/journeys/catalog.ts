// Owner-maintenance professional-review candidate. Content is deliberately
// descriptive and non-prescriptive. No goal, duration or nutrition target.
export const journeys = [
  {
    id: 'lose', name: 'LOSE', title: 'Build awareness',
    description: 'Get familiar with the tools, your own routine and the questions you want to discuss with your support team.',
    steps: [
      { category: 'Nutrition', title: 'Understand your food journal', body: 'Explore how to record meals, ingredients and drinks. Use packaging or a reliable nutrition source if you enter nutrition information. You can correct entries later.', href: '/nutrition#manual-food-logging', action: 'Explore food logging' },
      { category: 'Movement', title: 'Set up a movement journal', body: 'Choose activities you already know are appropriate for you. Add them to a personal workout and record what you actually did, rather than treating a template as a target.', href: '/training', action: 'Explore training' },
      { category: 'Wellness', title: 'Make room for reflection', body: 'Use a check-in to record how your day felt. Notice patterns without labeling individual days as successes or failures.', href: '/check-ins', action: 'Open check-ins' },
      { category: 'Support', title: 'Prepare your questions', body: 'Write down any questions you want to bring to your qualified professional. Your journal is a record, not a diagnosis or treatment plan.', href: '/progress', action: 'Review your journal' },
    ],
  },
  {
    id: 'transition', name: 'TRANSITION', title: 'Review what works for you',
    description: 'Explore the routines you find useful and consider how to adapt them when your circumstances change.',
    steps: [
      { category: 'Nutrition', title: 'Organize familiar meals', body: 'Use saved meals to make journaling familiar dishes easier. A saved meal records ingredients you choose; it is not a prescribed menu.', href: '/nutrition', action: 'Explore saved meals' },
      { category: 'Movement', title: 'Review your activity history', body: 'Look back at recorded sessions and note which activities fit your preferences and circumstances. Choose changes together with your support team when needed.', href: '/training', action: 'Review training' },
      { category: 'Wellness', title: 'Reflect on changing routines', body: 'Consider what changed in your schedule, environment or support. A journal can help you communicate these changes in your own words.', href: '/check-ins', action: 'Open check-ins' },
      { category: 'Support', title: 'Review patterns with support', body: 'Review your records across time instead of drawing conclusions from a single observation. Discuss questions about your goals with a qualified professional.', href: '/reports', action: 'Open reports' },
    ],
  },
  {
    id: 'thrive', name: 'THRIVE', title: 'Keep useful routines accessible',
    description: 'Keep the tools you value available, without a required outcome or a fixed timeframe.',
    steps: [
      { category: 'Nutrition', title: 'Keep your journal useful', body: 'Organize your saved foods and meals around what you actually eat. Review information for accuracy and update entries when recipes change.', href: '/nutrition', action: 'Open nutrition' },
      { category: 'Movement', title: 'Maintain a personal activity library', body: 'Keep workouts that reflect activities you have chosen with appropriate guidance. You can change or archive your own templates as your needs change.', href: '/training', action: 'Open training' },
      { category: 'Wellness', title: 'Check in on your priorities', body: 'Use your reflections to notice which routines still feel useful. It is fine to pause, change priorities or seek support.', href: '/check-ins', action: 'Open check-ins' },
      { category: 'Support', title: 'Keep a record for conversations', body: 'Bring relevant records and questions to your support team if you choose. You decide what to discuss; the app does not replace professional care.', href: '/reports', action: 'Review reports' },
    ],
  },
] as const;

export const mealJournalIdeas = [
  { name: 'Mixed rice dish', details: 'Record the rice, vegetables, protein ingredients, sauces and cooking oil that were actually used.' },
  { name: 'Soup or stew', details: 'Record the ingredients and the portion you served. If you cannot estimate individual ingredients, use a reliable prepared-food entry.' },
  { name: 'Sandwich or wrap', details: 'Record the bread or wrap, fillings, spreads and other ingredients you included.' },
  { name: 'Fruit and yogurt dish', details: 'Record the actual fruit, yogurt and any additions. Check the label for your particular product.' },
] as const;

export const starterWorkouts = [
  { id: 'movement-journal', name: 'Movement journal', description: 'A blank-target activity log for familiar walking and mobility activities.', exercises: ['Walking', 'Mobility flow'] },
  { id: 'bodyweight-journal', name: 'Bodyweight activity journal', description: 'A starting layout for recording familiar bodyweight activities if appropriate for you.', exercises: ['Bodyweight squat', 'Push-up'] },
  { id: 'gym-journal', name: 'Gym activity journal', description: 'A starting layout for recording familiar dumbbell activities if appropriate for you.', exercises: ['Goblet squat', 'Dumbbell row'] },
  { id: 'cardio-journal', name: 'Cardio activity journal', description: 'A starting layout for recording walking or cycling activities you already choose.', exercises: ['Walking', 'Cycling'] },
] as const;

export function getJourney(id: string) {
  return journeys.find(journey => journey.id === id);
}

export function getStarterWorkout(id: string) {
  return starterWorkouts.find(workout => workout.id === id);
}

// Match only active global exercises, never a similarly named private record.
export function resolveStarterExercises<T extends {id: string; name: string; owner_user_id: string | null; is_active: boolean}>(preset: typeof starterWorkouts[number], exercises: readonly T[]) {
  const resolved = preset.exercises.map(name => exercises.filter(exercise => exercise.owner_user_id === null && exercise.is_active && exercise.name === name));
  return resolved.every(matches => matches.length === 1) ? resolved.map(matches => matches[0]!) : null;
}
