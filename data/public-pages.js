// Content for the public pages, based on the SRCA materials in Background/.
// Confirm photo consent and any changing figures with SRCA before launch.

const homeRepairPhotos = {
  before: {
    file: 'home-repair-before', width: 1200, height: 900,
    alt: 'A small home with damaged corrugated metal walls and roof before repair.',
    caption: 'Before the repair', consentStatus: 'confirm before publication',
  },
  after: {
    file: 'home-repair-after', width: 960, height: 720,
    alt: 'A repaired home raised on posts, with blue walls and a covered veranda.',
    caption: 'After the repair', consentStatus: 'confirm before publication',
  },
};

const aboutHeroPhoto = {
  file: 'about-islands', width: 1200, height: 900, alt: '',
};

const workHeroPhoto = {
  file: 'work-hero-8957', width: 1280, height: 1707, alt: '',
};

const involvedHeroPhoto = {
  file: 'involved-hero', width: 1600, height: 1200, alt: '',
};

const aboutTeamPhoto = {
  file: 'about-team', width: 1600, height: 1200,
  alt: 'A group poses together inside the Solomon Rise & Care office.',
};

const aboutFoundersPhoto = {
  file: 'about-founders', width: 960, height: 1280,
  alt: 'Corey and Janis Lindley pose with children and adults beside a large water tank.',
};

const aboutStoryPhoto = {
  file: 'about-education', width: 1600, height: 1200,
  alt: 'Students in green uniforms and adults pose together outdoors.',
};

const workPillarPhotos = {
  education: {
    file: 'work-education', width: 1600, height: 1200,
    alt: 'Children gather in a classroom during a lesson.',
  },
  washStation: {
    file: 'work-wash-station', width: 960, height: 1280,
    alt: 'A large water storage tank and outdoor washing sink beside a building.',
  },
  homeConstruction: {
    file: 'work-home-construction', width: 960, height: 1280,
    alt: 'A timber frame for a home under construction among tropical trees.',
  },
  jobCreation: {
    file: 'work-job-creation', width: 1200, height: 900,
    alt: 'Community members gather around a table during a small-business class.',
  },
};

const involvementPaths = [
  {
    type: 'donor',
    title: 'Give toward lasting work',
    text: 'Support education, clean water, safer homes, humanitarian help, or locally led job creation. Tell the team what matters to you and ask how results are reported.',
    action: 'Talk with SR&C about giving',
  },
  {
    type: 'university',
    title: 'Bring a university team',
    text: 'Students and faculty can work on practical questions raised by communities, such as water-system design or a business plan. The project brief describes milestone-based funding and progress reports.',
    action: 'Propose a student project',
    more: { href: '/university-projects', label: 'See example projects' },
  },
  {
    type: 'business',
    title: 'Share business experience',
    text: 'Businesses and experienced professionals can offer mentoring, practical expertise, or in-kind support to help SR&C’s local business work grow.',
    action: 'Offer business support',
  },
  {
    type: 'volunteer',
    title: 'Volunteer or mentor',
    text: 'Share time or skills that support education, family wellbeing, or the development of local businesses.',
    action: 'Ask about volunteering',
  },
];

module.exports = { homeRepairPhotos, aboutHeroPhoto, workHeroPhoto, involvedHeroPhoto, aboutTeamPhoto, aboutFoundersPhoto, aboutStoryPhoto, workPillarPhotos, involvementPaths };
