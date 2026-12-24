// (imported after the seal and before anything that takes up what others made: with no seal, that never starts)
import { isSealed } from "./seal";

if (!isSealed()) throw new Error("It isn't sealed");
