import type { Question } from "../types";

export const ATTENDANCE_MINIMUM = 80; // UC-I-09

export type ExamCategory = "MID_EXAM" | "FINAL_EXAM" | "QUIZ" | "TEST" | "PRACTICE";

// Single source of truth: the union type, the <select>, and the AI flow all use this.
export const EXAM_CATEGORIES: { value: ExamCategory; label: string }[] = [
  { value: "MID_EXAM", label: "Midterm Exam (20%)" },
  { value: "FINAL_EXAM", label: "Final Exam (30%)" },
  { value: "QUIZ", label: "Quiz Assessment" },
  { value: "TEST", label: "Laboratory Test" },
  { value: "PRACTICE", label: "Practice" },
];

export const DEFAULT_EXAM_INSTRUCTIONS =
  "Answer all questions carefully. The countdown timer runs in real-time. Continuous auto-save is enabled.";

// Function => fresh copy each call, so editing the builder never mutates the template.
export const getSampleMidtermQuestions = (): Question[] => [
  {
    questionText: "What is the primary architectural purpose of an API Gateway in distributed university platforms?",
    questionType: "MCQ",
    options: [
      "Unified request routing, SSL termination, and rate limiting",
      "Disabling all client credentials and authentication",
      "Storing monolithic frontend HTML directly in database",
      "Bypassing network security firewalls without SSL",
    ],
    correctAnswer: "Unified request routing, SSL termination, and rate limiting",
    marks: 5,
  },
  {
    questionText: "True or False: In Mekdela Amba University grading policy, continuous assessment accounts for 50% of the course grade.",
    questionType: "TF",
    options: ["True", "False"],
    correctAnswer: "True",
    marks: 5,
  },
  {
    questionText: "Which database index structure provides logarithmic time complexity O(log N) for equality and range queries?",
    questionType: "MCQ",
    options: ["B-Tree Index", "Linear Linked List", "Unsorted Heap Array", "Random Shuffle Buffer"],
    correctAnswer: "B-Tree Index",
    marks: 5,
  },
  {
    questionText: "Which HTTP status code signifies that a batch job has been accepted for processing but is not yet completed?",
    questionType: "MCQ",
    options: ["202 Accepted", "200 OK", "301 Moved Permanently", "400 Bad Request"],
    correctAnswer: "202 Accepted",
    marks: 5,
  },
];