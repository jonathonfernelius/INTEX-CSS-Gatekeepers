// Content for the University projects board (/university-projects).
//
// Decision: `projects` is one plain list shaped like the rows of a future
// `university_projects` table, so a SQL query can replace it later without
// changing the template or the filters.
//
// Every project below is an EXAMPLE drawn only from work SR&C already
// describes in data/site-content.js and data/public-pages.js. None of them
// has been agreed with SRCA yet. Text in [BRACKETS] is a placeholder that
// SRCA must confirm; don't replace it with invented details.
//
// Field guide for each project (keep each text to one short sentence):
//   slug         unique id, used in the page anchor
//   title        short name of the project
//   pillar       one of the `pillars` keys below
//   problem      the need, as SR&C describes it
//   tasks        what a student team would do
//   disciplines  keys from `disciplines` below
//   mode         one of the `modes` keys below
//   term         length or timing
//   deliverables what the team hands over
//   status       one of the `statuses` keys below
//   example      true until SRCA confirms the project is real

const pillars = {
  education: 'Education',
  'water-shelter': 'Water & shelter',
  jobs: 'Job creation',
  data: 'Data & reporting',
};

const disciplines = {
  business: 'Business',
  marketing: 'Marketing',
  engineering: 'Engineering',
  construction: 'Construction',
  'public-health': 'Public health',
  education: 'Education',
  'social-work': 'Social work',
  agriculture: 'Agriculture',
  'information-systems': 'Information systems',
  statistics: 'Statistics',
};

const modes = {
  remote: 'Remote',
  hybrid: 'Hybrid',
  'on-site': 'On site',
};

// `open`, `in-progress` and `completed` are ready for real projects once
// SRCA confirms them. Until then every listed project is an `idea`.
const statuses = {
  idea: 'Example',
  open: 'Open',
  'in-progress': 'In progress',
  completed: 'Completed',
};

const projects = [
  {
    slug: 'mentoring-program-guide',
    title: 'Student mentoring guide',
    pillar: 'education',
    problem: 'SR&C mentors the 977 children and youth whose school fees it pays.',
    tasks: 'Document how mentoring works today and draft a simple guide for mentors.',
    disciplines: ['education', 'social-work'],
    mode: 'remote',
    term: 'One semester [TO CONFIRM]',
    deliverables: ['Mentoring guide', 'Check-in templates'],
    status: 'idea',
    example: true,
  },
  {
    slug: 'school-fee-tracking',
    title: 'School fee tracking',
    pillar: 'education',
    problem: 'SR&C pays school fees from nursery through Form 7.',
    tasks: 'Design a simple way to track fee payments and student progress each term.',
    disciplines: ['information-systems', 'business'],
    mode: 'remote',
    term: 'One semester [TO CONFIRM]',
    deliverables: ['Process map', 'Tracking tool design'],
    status: 'idea',
    example: true,
  },
  {
    slug: 'wash-station-design-review',
    title: 'WASH station design review',
    pillar: 'water-shelter',
    problem: 'Local crews have built 105 WASH stations serving 450+ people.',
    tasks: 'Review the design with the crews and suggest changes for cost and durability.',
    disciplines: ['engineering', 'public-health'],
    mode: 'hybrid',
    term: '[TO CONFIRM]',
    deliverables: ['Design review', 'Parts list', 'Maintenance checklist'],
    status: 'idea',
    example: true,
  },
  {
    slug: 'cyclone-ready-repairs',
    title: 'Cyclone-ready repairs',
    pillar: 'water-shelter',
    problem: 'SR&C repairs and reinforces homes for widows, the elderly and single parents.',
    tasks: 'Write low-cost reinforcement guidelines local builders can follow.',
    disciplines: ['engineering', 'construction'],
    mode: 'hybrid',
    term: '[TO CONFIRM]',
    deliverables: ['Illustrated guidelines', 'Materials and cost sheet'],
    status: 'idea',
    example: true,
  },
  {
    slug: 'cafe-pilot-business-plan',
    title: 'Café pilot business plan',
    pillar: 'jobs',
    problem: 'SR&C’s women’s team is planning a six-month café and shave ice pilot.',
    tasks: 'Test pricing, costs and location, and set measures to judge the pilot.',
    disciplines: ['business', 'marketing'],
    mode: 'remote',
    term: 'One semester [TO CONFIRM]',
    deliverables: ['Business plan', 'Cost model'],
    status: 'idea',
    example: true,
  },
  {
    slug: 'farming-pilot-market-study',
    title: 'Farming pilot market study',
    pillar: 'jobs',
    problem: 'SR&C’s farming pilot raises chickens, pigs and crops for local markets.',
    tasks: 'Study local demand and prices, and plan how the pilot could grow.',
    disciplines: ['agriculture', 'business'],
    mode: 'hybrid',
    term: '[TO CONFIRM]',
    deliverables: ['Market study', 'Growth options'],
    status: 'idea',
    example: true,
  },
  {
    slug: 'her-project-makira',
    title: 'HER Project (proposed)',
    pillar: 'jobs',
    problem: 'A possible collaboration with World Vision in Makira on reusable pads and health education.',
    tasks: '[SCOPE TO CONFIRM WITH SRCA AND WORLD VISION]',
    disciplines: ['public-health', 'business'],
    mode: 'remote',
    term: '[TO CONFIRM]',
    deliverables: ['[TO CONFIRM]'],
    status: 'idea',
    example: true,
  },
  {
    slug: 'field-reporting-dashboard',
    title: 'Results from field data',
    pillar: 'data',
    problem: 'SR&C staff log their work in a field app.',
    tasks: 'Design reports that turn field entries into clear results for partners.',
    disciplines: ['information-systems', 'statistics'],
    mode: 'remote',
    term: 'One semester [TO CONFIRM]',
    deliverables: ['Report designs', 'Data quality checklist'],
    status: 'idea',
    example: true,
  },
];

// How a partnership works. "Funding released at milestones" is SR&C's own
// description; everything in brackets needs SRCA to confirm.
const partnershipSteps = [
  { title: 'Reach out', text: 'Tell us about your course and timeline.' },
  { title: 'Scope it', text: 'Agree on the problem and deliverables together.' },
  { title: 'Set milestones', text: 'Funding is released at each milestone. [TO CONFIRM]' },
  { title: 'Do the work', text: 'Remote or on site, with progress reports.' },
  { title: 'Hand over', text: 'SR&C keeps using what you build.' },
];

const faqs = [
  { q: 'Do students need to travel?', a: 'Not always. Most examples can be done remotely. On-site hosting is [TO CONFIRM].' },
  { q: 'How is safety handled?', a: '[SRCA TO CONFIRM] Your university’s travel policies also apply.' },
  { q: 'What does it cost?', a: 'Funding is released at milestones. Costs are [TO CONFIRM].' },
  { q: 'Can students earn credit?', a: 'Credit is arranged by your university. SR&C can share the scope your faculty need.' },
  { q: 'How far ahead should we plan?', a: '[TO CONFIRM] Reach out before your term starts.' },
  { q: 'Can we propose our own project?', a: 'Yes, if it supports education, water and shelter, or jobs.' },
];

module.exports = { pillars, disciplines, modes, statuses, projects, partnershipSteps, faqs };
