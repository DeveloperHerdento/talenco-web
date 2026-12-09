export type TestimonialKey = "hiroyuki" | "grace";

export type Testimonial = {
  key: TestimonialKey;
  name: string;
};

export const TESTIMONIALS: Testimonial[] = [
  { key: "hiroyuki", name: "Hiroyuki Kamano" },
  { key: "grace", name: "Grace" },
];
