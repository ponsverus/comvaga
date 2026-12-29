import test from 'node:test';
import assert from 'node:assert/strict';
import { getBookingItemCountError, getBookingSelectionError } from '../../src/features/booking/bookingSelection.js';
test('normal batches respect the ten appointment ceiling, assisted batches retain their policy',()=>{
 assert.equal(getBookingItemCountError(10),null);assert.equal(getBookingItemCountError(11),'booking_item_limit_exceeded');
 assert.equal(getBookingSelectionError(Array.from({length:11},()=>({duration_minutes:5})),true),null);
 assert.equal(getBookingSelectionError([{duration_minutes:1001}],true),'booking_duration_limit_exceeded');
});
