import type { DefaultLetterTemplateDef } from './default-templates.data';

/**
 * Templates used by Employee Management → Employee Documents:
 *  - while employed: Employee Information letter;
 *  - after resignation: Handover Document and No Dues Certificate (next to the
 *    existing Resignation Acceptance, Experience Certificate and Relieving).
 */
export const EMPLOYEE_DOCUMENT_TEMPLATES: DefaultLetterTemplateDef[] = [
  // EMPLOYEE INFORMATION LETTER
  {
    letterType: 'employee_info',
    name: 'Employee Information Letter',
    titleBangla: 'কর্মকর্তা/কর্মচারী তথ্য বিবরণী',
    titleEnglish: 'Employee Information Letter',
    memoPrefix: 'MGP/HR/EIL',
    subjectTemplate: 'বিষয়ঃ কর্মকর্তা/কর্মচারীর ব্যক্তিগত ও চাকরি সংক্রান্ত তথ্য বিবরণী।',
    hasEmployeeAcknowledgment: true,
    acknowledgementText: 'আমি প্রত্যয়ন করছি যে, উপরোক্ত সকল তথ্য সঠিক ও পূর্ণাঙ্গ। কোনো তথ্য পরিবর্তন হলে আমি তাৎক্ষণিকভাবে Admin & HR বিভাগকে লিখিতভাবে অবহিত করব।',
    infoFields: [
      { key: 'employeeName', labelBangla: 'কর্মচারীর নাম', source: 'employee', employeeField: 'name', required: true },
      { key: 'employeeCode', labelBangla: 'Employee ID', source: 'employee', employeeField: 'employeeId', required: true },
      { key: 'fatherOrHusbandName', labelBangla: 'পিতা/স্বামীর নাম', source: 'custom', required: false },
      { key: 'motherName', labelBangla: 'মাতার নাম', source: 'custom', required: false },
      { key: 'dateOfBirth', labelBangla: 'জন্ম তারিখ', source: 'employee', employeeField: 'dateOfBirth', required: false, type: 'date' },
      { key: 'gender', labelBangla: 'লিঙ্গ', source: 'employee', employeeField: 'gender', required: false },
      { key: 'bloodGroup', labelBangla: 'রক্তের গ্রুপ', source: 'employee', employeeField: 'bloodGroup', required: false },
      { key: 'nationality', labelBangla: 'জাতীয়তা', source: 'employee', employeeField: 'nationality', required: false },
      { key: 'nidPassport', labelBangla: 'জাতীয় পরিচয়পত্র / পাসপোর্ট নম্বর', source: 'employee', employeeField: 'nidPassport', required: false },
      { key: 'mobileNumber', labelBangla: 'মোবাইল নম্বর', source: 'employee', employeeField: 'mobileNumber', required: false },
      { key: 'email', labelBangla: 'ইমেইল', source: 'employee', employeeField: 'email', required: false },
      { key: 'presentAddress', labelBangla: 'বর্তমান ঠিকানা', source: 'employee', employeeField: 'presentAddress', required: false },
      { key: 'permanentAddress', labelBangla: 'স্থায়ী ঠিকানা', source: 'employee', employeeField: 'permanentAddress', required: false },
      { key: 'emergencyContact', labelBangla: 'জরুরি যোগাযোগ', source: 'employee', employeeField: 'emergencyContact', required: false },
      { key: 'designation', labelBangla: 'পদবী', source: 'employee', employeeField: 'jobPosition', required: true },
      { key: 'department', labelBangla: 'বিভাগ', source: 'employee', employeeField: 'department', required: true },
      { key: 'branch', labelBangla: 'কর্মস্থল / শাখা', source: 'employee', employeeField: 'branches', required: true },
      { key: 'employeeType', labelBangla: 'চাকরির ধরন', source: 'employee', employeeField: 'employeeType', required: false },
      { key: 'joiningDate', labelBangla: 'যোগদানের তারিখ', source: 'employee', employeeField: 'joiningDate', required: false, type: 'date' },
      { key: 'reportingAuthority', labelBangla: 'রিপোর্টিং কর্তৃপক্ষ', source: 'employee', employeeField: 'reportingAuthorityName', required: false },
    ],
    sections: [
      {
        sectionNumber: '২',
        titleBangla: 'প্রত্যয়ন',
        introText: 'এতদ্বারা প্রত্যয়ন করা যাচ্ছে যে, উপরোক্ত তথ্য বিবরণীতে উল্লিখিত ব্যক্তি Multi Gym Premium & Multi Gym-এর একজন নিয়মিত কর্মকর্তা/কর্মচারী এবং বর্তমানে উল্লিখিত পদে কর্মরত আছেন। প্রতিষ্ঠানের নথিতে সংরক্ষিত তথ্যের ভিত্তিতে এই বিবরণী প্রস্তুত করা হলো।',
      },
      {
        sectionNumber: '৩',
        titleBangla: 'তথ্য হালনাগাদ ও গোপনীয়তা',
        clauses: [
          '(ক) ঠিকানা, মোবাইল নম্বর বা জরুরি যোগাযোগের তথ্য পরিবর্তন হলে ০৭ (সাত) দিনের মধ্যে Admin & HR বিভাগকে জানাতে হবে।',
          '(খ) প্রদত্ত কোনো তথ্য মিথ্যা বা বিভ্রান্তিকর প্রমাণিত হলে প্রতিষ্ঠানের নীতিমালা অনুযায়ী ব্যবস্থা গ্রহণ করা হবে।',
          '(গ) এই বিবরণীর তথ্য সম্পূর্ণ গোপনীয় এবং শুধুমাত্র দাপ্তরিক প্রয়োজনে ব্যবহৃত হবে।',
        ],
      },
    ],
  },

  // HANDOVER DOCUMENT
  {
    letterType: 'handover',
    name: 'Handover Document',
    titleBangla: 'দায়িত্ব হস্তান্তর পত্র',
    titleEnglish: 'Handover Document',
    memoPrefix: 'MGP/HR/HOD',
    subjectTemplate: 'বিষয়ঃ দায়িত্ব, নথিপত্র ও সম্পদ হস্তান্তর প্রসঙ্গে।',
    hasEmployeeAcknowledgment: true,
    acknowledgementText: 'আমি উপরোক্ত সকল দায়িত্ব, নথিপত্র ও সম্পদ যথাযথভাবে বুঝিয়ে দিয়েছি এবং হস্তান্তর গ্রহণকারী তা বুঝে পেয়েছেন।',
    infoFields: [
      { key: 'employeeName', labelBangla: 'হস্তান্তরকারীর নাম', source: 'employee', employeeField: 'name', required: true },
      { key: 'employeeCode', labelBangla: 'Employee ID', source: 'employee', employeeField: 'employeeId', required: true },
      { key: 'designation', labelBangla: 'পদবী', source: 'employee', employeeField: 'jobPosition', required: true },
      { key: 'department', labelBangla: 'বিভাগ', source: 'employee', employeeField: 'department', required: true },
      { key: 'branch', labelBangla: 'কর্মস্থল / শাখা', source: 'employee', employeeField: 'branches', required: true },
      { key: 'handoverDate', labelBangla: 'হস্তান্তরের তারিখ', source: 'custom', required: true, type: 'date' },
      { key: 'lastWorkingDate', labelBangla: 'সর্বশেষ কর্মদিবস', source: 'custom', required: false, type: 'date' },
      { key: 'receiverName', labelBangla: 'হস্তান্তর গ্রহণকারীর নাম', source: 'custom', required: true },
      { key: 'receiverDesignation', labelBangla: 'গ্রহণকারীর পদবী', source: 'custom', required: false },
      { key: 'handoverItems', labelBangla: 'হস্তান্তরকৃত দায়িত্ব ও বিষয়াদি', source: 'custom', required: false, type: 'textarea' },
    ],
    sections: [
      {
        sectionNumber: '২',
        titleBangla: 'হস্তান্তর বিবরণ',
        introText: 'প্রতিষ্ঠানের নির্দেশনা অনুযায়ী উপরোক্ত কর্মকর্তা/কর্মচারী তাঁর উপর অর্পিত সকল দায়িত্ব, চলমান কাজ, নথিপত্র ও প্রতিষ্ঠানের সম্পদ উল্লিখিত তারিখে হস্তান্তর গ্রহণকারীর নিকট বুঝিয়ে দিয়েছেন।',
      },
      {
        sectionNumber: '৩',
        titleBangla: 'হস্তান্তরকৃত দায়িত্ব ও বিষয়াদি',
        detailsKey: 'handoverItems',
      },
      {
        sectionNumber: '৪',
        titleBangla: 'হস্তান্তরের তালিকা',
        clauses: [
          '(ক) চলমান কাজ, দৈনন্দিন রিপোর্ট ও পেন্ডিং বিষয়সমূহ।',
          '(খ) মেম্বার, ভেন্ডর ও অভ্যন্তরীণ যোগাযোগের প্রয়োজনীয় তথ্য।',
          '(গ) দাপ্তরিক নথিপত্র, ফাইল ও রেজিস্টার।',
          '(ঘ) সফটওয়্যার, ইমেইল ও অন্যান্য সিস্টেমের অ্যাক্সেস ও Password।',
          '(ঙ) আইডি কার্ড, চাবি, ডিভাইস, ইউনিফর্ম ও অন্যান্য সম্পদ।',
        ],
      },
      {
        sectionNumber: '৫',
        titleBangla: 'ঘোষণা',
        introText: 'হস্তান্তরের পর কোনো বিষয় অসম্পূর্ণ বা অস্পষ্ট পাওয়া গেলে হস্তান্তরকারী প্রয়োজনীয় তথ্য প্রদানে সহযোগিতা করবেন। এই পত্রের একটি অনুলিপি উভয় পক্ষ ও ব্যক্তিগত নথিতে সংরক্ষিত থাকবে।',
      },
    ],
  },

  // NO DUES CERTIFICATE
  {
    letterType: 'no_dues',
    name: 'No Dues Certificate',
    titleBangla: 'দায়মুক্তি সনদ',
    titleEnglish: 'No Dues Certificate',
    memoPrefix: 'MGP/HR/NDC',
    subjectTemplate: 'বিষয়ঃ প্রতিষ্ঠানের নিকট কোনো পাওনা / দায় না থাকার প্রত্যয়ন।',
    hasEmployeeAcknowledgment: false,
    infoFields: [
      { key: 'employeeName', labelBangla: 'কর্মচারীর নাম', source: 'employee', employeeField: 'name', required: true },
      { key: 'employeeCode', labelBangla: 'Employee ID', source: 'employee', employeeField: 'employeeId', required: true },
      { key: 'designation', labelBangla: 'সর্বশেষ পদবী', source: 'employee', employeeField: 'jobPosition', required: true },
      { key: 'department', labelBangla: 'বিভাগ', source: 'employee', employeeField: 'department', required: true },
      { key: 'branch', labelBangla: 'কর্মস্থল / শাখা', source: 'employee', employeeField: 'branches', required: true },
      { key: 'joiningDate', labelBangla: 'যোগদানের তারিখ', source: 'employee', employeeField: 'joiningDate', required: false, type: 'date' },
      { key: 'lastWorkingDate', labelBangla: 'সর্বশেষ কর্মদিবস', source: 'custom', required: true, type: 'date' },
      { key: 'clearanceDate', labelBangla: 'Clearance সম্পন্নের তারিখ', source: 'custom', required: true, type: 'date' },
    ],
    sections: [
      {
        sectionNumber: '২',
        titleBangla: 'প্রত্যয়ন',
        introText: 'এতদ্বারা প্রত্যয়ন করা যাচ্ছে যে, উপরোক্ত কর্মকর্তা/কর্মচারী Multi Gym Premium & Multi Gym-এর সকল সংশ্লিষ্ট বিভাগ হতে Clearance সম্পন্ন করেছেন। প্রতিষ্ঠানের নিকট তাঁর কোনো আর্থিক দায়, অগ্রিম, ঋণ বা সম্পদ ফেরত বাকি নেই এবং তাঁর নিকটও প্রতিষ্ঠানের কোনো পাওনা অবশিষ্ট নেই।',
      },
      {
        sectionNumber: '৩',
        titleBangla: 'বিভাগভিত্তিক Clearance',
        clauses: [
          '(ক) হিসাব বিভাগ (Accounts): অগ্রিম, ঋণ ও আর্থিক লেনদেন নিষ্পত্তি সম্পন্ন।',
          '(খ) প্রশাসন ও মানবসম্পদ বিভাগ (Admin & HR): আইডি কার্ড, নথিপত্র ও দায়িত্ব হস্তান্তর সম্পন্ন।',
          '(গ) সম্পদ / স্টোর: ইউনিফর্ম, চাবি, যন্ত্রপাতি ও অন্যান্য সম্পদ ফেরত সম্পন্ন।',
          '(ঘ) আইটি: সফটওয়্যার, ইমেইল ও Attendance Device অ্যাক্সেস প্রত্যাহার সম্পন্ন।',
        ],
      },
      {
        sectionNumber: '৪',
        titleBangla: 'শুভকামনা',
        introText: 'তাঁর অনুরোধের ভিত্তিতে এই সনদ প্রদান করা হলো। আমরা তাঁর ভবিষ্যৎ জীবনের সার্বিক সফলতা কামনা করি।',
      },
    ],
  },
];
