/**
 * Official municipal & public water grievance authority directory.
 * Note: AQUANEX guides citizens to these portals and records user-entered reference numbers;
 * it does not perform automated third-party portal submissions without an approved integration.
 */
export const PUBLIC_WATER_AUTHORITIES = Object.freeze([
  {
    authorityCode: 'BWSSB',
    authorityName: 'Bangalore Water Supply and Sewerage Board (BWSSB)',
    jurisdiction: 'Bengaluru Urban Water & Sewerage',
    officialChannelUrl: 'https://bwssb.karnataka.gov.in',
    automatedSubmissionSupported: false,
    guidance:
      'Submit your pipeline leak or supply complaint directly on the official BWSSB portal, then record the generated grievance reference number in AQUANEX.',
  },
  {
    authorityCode: 'CPGRAMS',
    authorityName: 'Centralised Public Grievance Redress and Monitoring System (CPGRAMS)',
    jurisdiction: 'National Public Grievance Portal (India)',
    officialChannelUrl: 'https://pgportal.gov.in',
    automatedSubmissionSupported: false,
    guidance:
      'Use CPGRAMS for escalated civic or municipal water infrastructure grievances and enter your CPGRAMS registration number here to track follow-ups.',
  },
  {
    authorityCode: 'BMC_WATER',
    authorityName: 'Brihanmumbai Municipal Corporation (BMC) Civic Portal',
    jurisdiction: 'Mumbai Municipal Water Supply',
    officialChannelUrl: 'https://portal.mcgm.gov.in',
    automatedSubmissionSupported: false,
    guidance:
      'Lodge Mumbai water supply or burst-main complaints via the official BMC portal and store the docket number here.',
  },
  {
    authorityCode: 'DJB',
    authorityName: 'Delhi Jal Board (DJB)',
    jurisdiction: 'NCT Delhi Water & Sewerage',
    officialChannelUrl: 'https://delhijalboard.delhi.gov.in',
    automatedSubmissionSupported: false,
    guidance:
      'Submit Delhi water supply or leakage complaints on the official DJB portal and log the tracking ID here.',
  },
]);

export const PUBLIC_AUTHORITY_CODES = Object.freeze(
  PUBLIC_WATER_AUTHORITIES.map((a) => a.authorityCode)
);

export const PUBLIC_COMPLAINT_STATUS = Object.freeze({
  NOT_SUBMITTED: 'NOT_SUBMITTED',
  SUBMITTED: 'SUBMITTED',
  ACKNOWLEDGED: 'ACKNOWLEDGED',
  IN_PROGRESS: 'IN_PROGRESS',
  RESOLVED: 'RESOLVED',
  REJECTED: 'REJECTED',
});

export const PUBLIC_COMPLAINT_STATUS_LIST = Object.freeze(
  Object.values(PUBLIC_COMPLAINT_STATUS)
);
