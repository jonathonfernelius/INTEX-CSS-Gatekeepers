// Content for the home page.
//
// Decision: content lives in one plain module so the page can be built before
// the PostgreSQL database exists. Each export matches a table we expect to
// create (results, pillars, photos), so a list here can later be swapped for
// a SQL query without changing the template.
//
// Facts come only from SRCA's kickoff deck (SR&C program data, November 2026).
// Anything not known yet is a [BRACKETED PLACEHOLDER], never an invented fact.

// Headline results. On the finished site these are calculated from approved
// field-app entries, each with its own as-of date. `value` is the number the
// counter animates to; `suffix` is shown after it.
const results = {
  asOf: 'November 2026',
  source: 'SR&C program data',
  items: [
    { value: 977, suffix: '', label: 'children and youth kept in school this year', mark: 'child', perMark: 3 },
    { value: 105, suffix: '', label: 'WASH stations built, bringing safe water to 450+ people', mark: 'drop' },
    { value: 110, suffix: '', label: 'local employees on the SR&C team', mark: 'person' },
    { value: 65, suffix: '', label: 'widows and single mothers receiving food support', mark: 'bowl' },
  ],
};

// Home page photos, stored in public/img/photos/. Each has 480px, 720px and
// full-size WebP copies; `width` and `height` are the full-size dimensions.
// - "srca-*" photos come from SRCA's own kickoff deck. SRCA still needs to
//   confirm consent for each person shown (a guardian's for children).
// - "srca-business-class" and "srca-office-team" come from
//   approved-images/ (SRCA's materials shared with students).
const photo = (file, width, height, alt, caption) => ({ file, width, height, alt, caption });

const homePhotos = {
  education: photo('srca-education', 1079, 1239,
    'Smiling children stand on a dirt path in front of wooden village homes.',
    'Children in a village outside Honiara'),
  'water-shelter': photo('srca-water', 879, 1079,
    'A new blue water tank beside a raised wooden home under construction.',
    'A new water tank, installed by a local SR&C crew'),
  jobs: photo('srca-jobs', 879, 1239,
    'An SR&C crew lays concrete blocks for a foundation on a hillside.',
    'An SR&C crew laying a foundation'),
  model: photo('srca-business-class', 1600, 1200,
    'Women sit around a long table with notes and phones during a small business class in a wood-panelled room.',
    'An SR&C small business class'),
  team: photo('srca-office-team', 1600, 1200,
    'Members of the SR&C team gather for a group photo in their Honiara office.',
    'Part of the SR&C team in Honiara'),
};

// The three pillars, shown as an interactive switcher on the home page.
const pillars = [
  {
    slug: 'education',
    name: 'Education',
    ghari: 'Ndɔni',
    ghariMeaning: 'to know',
    summary: 'School fees, uniforms and mentoring so children can stay in school.',
    stat: { value: '977', label: 'children and youth in school this year' },
    lede: 'In the Solomon Islands, families pay school fees. Without help, many children simply can’t attend.',
    points: [
      'School fees from nursery through Form 7, the local equivalent of K–12',
      'An authorized provider of Church P-13 education funds',
      'Uniforms, books and supplies for families with no income',
      'Mentoring for both academic and spiritual growth',
    ],
  },
  {
    slug: 'water-shelter',
    name: 'Clean water & shelter',
    ghari: 'Mauri',
    ghariMeaning: 'life, to be alive',
    summary: 'Water stations, safer homes and food for the families most in need.',
    stat: { value: '105', label: 'WASH stations serving 450+ people' },
    lede: 'A water tank, toilet, shower and sink at a family’s home changes daily life, especially for women and children.',
    points: [
      'WASH stations at members’ homes: tank, toilet, shower and sink',
      'Repairs for widows, the elderly and single parents',
      'Homes reinforced against cyclones and other disasters',
      'Food support for 65 widows and single mothers',
    ],
  },
  {
    slug: 'jobs',
    name: 'Job creation',
    ghari: 'Aŋgo',
    ghariMeaning: 'to work',
    summary: 'SR&C-owned businesses that hire locally, so people learn a job first.',
    stat: { value: '110', label: 'local employees' },
    lede: 'About 9,000 young Solomon Islanders enter the job market each year, but only about 2,100 formal jobs are created.',
    points: [
      'SR&C starts and owns small businesses and hires locally',
      'Employees learn to hold a job before running their own business',
      'Local crews build the water stations and repair homes',
      'Two six-month pilots: a café and a farming operation',
    ],
  },
];

// The SR&C-owned business pilots, shown under "Our model".
const pilots = [
  { slug: 'cafe-shave-ice', name: 'Café & shave ice shop', text: 'Led by the SR&C women’s team, outside the hotels near Pematina Plaza or the port.' },
  { slug: 'her-project', name: 'HER Project', proposed: true, text: 'A possible collaboration with World Vision in Makira Province: reusable pads and health education.' },
  { slug: 'farming-gardens', name: 'Farming & gardens', text: 'Chickens, pigs and crops for local markets, where poultry demand is high.' },
];

// Public organizational contact from the supplied company profile.
// A named contact person has not yet been confirmed.
const contact = {
  email: 'solomonriseandcare@gmail.com',
  phones: [
    { label: '+677 715 0132', href: '+6777150132' },
    { label: '+677 756 6868', href: '+6777566868' },
  ],
  officeAddress: [
    'Unit F, ACE Compound',
    'Kukum Highway',
    'Honiara, Solomon Islands'
  ],
  mailingAddress: [
    'PO Box 739',
    'Honiara, Solomon Islands'
  ],
  registration: 'CT 134 of 2026',
  paths: [
    { chip: 'Donor', title: 'Give', who: 'Individual donors', text: 'Fund school fees, water stations, safe homes and new jobs.', subject: 'Giving to SR&C' },
    { chip: 'Foundation', title: 'Fund a program', who: 'Foundations and funders', text: 'Partner on a pillar, with results reported from field data.', subject: 'Funding a program' },
    { chip: 'University', title: 'Send a student team', who: 'Universities', text: 'Take on a real problem, with funding released at milestones.', subject: 'University partnership', link: { href: '/university-projects', label: 'See example projects' } },
    { chip: 'Business', title: 'Share your expertise', who: 'Businesses and mentors', text: 'Mentor a new SR&C business or contribute in-kind.', subject: 'Business partnership' },
  ],
};

// The "Donate" panel. Everything here is a placeholder until SRCA chooses a
// giving platform (for example Stripe, Givebutter or PayPal Giving). Set
// `url` to that platform's donation page; the chosen amount is added to it
// as ?amount=.
const donate = {
  url: null,
  heading: 'Support Solomon Rise & Care',
  text: 'Choose an amount to preview the giving form.',
  amounts: [25, 50, 100, 250],
  note: 'Online giving is currently unavailable.',
};

module.exports = { results, homePhotos, pillars, pilots, contact, donate };
