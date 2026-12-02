/** Conventional Commits, with scopes matching the monorepo layout. */
export default {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'scope-enum': [
      2,
      'always',
      ['web', 'api', 'contracts', 'shared', 'ci', 'docs', 'deps', 'repo'],
    ],
    'subject-case': [2, 'never', ['upper-case', 'pascal-case', 'start-case']],
  },
};
