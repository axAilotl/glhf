import fs from "node:fs";
import { compareReviews } from "./study-review.js";
const read = (file) => JSON.parse(fs.readFileSync(file));
const [left, right] = process.argv.slice(2);
console.log(JSON.stringify(compareReviews(read(left), read(right)), null, 2));
