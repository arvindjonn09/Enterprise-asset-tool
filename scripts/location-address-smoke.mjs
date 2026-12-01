import assert from 'node:assert/strict';
import { geographyFromAddress, locationCountries, locationCountry } from '../src/lib/assets/location-address.ts';

const cases = [
  ['Sydney NSW 2000', 'APAC', 'Australia', 'New South Wales', 'Sydney'],
  ['Macquarie Park NSW', 'APAC', 'Australia', 'New South Wales', 'Macquarie Park'],
  ['25 George Street\nPerth WA 6000\nAustralia', 'APAC', 'Australia', 'Western Australia', 'Perth'],
  ['Bengaluru, Karnataka 560001, India', 'APAC', 'India', 'Karnataka', 'Bengaluru'],
  ['London, England SW1A 2AA, UK', 'EMEA', 'United Kingdom', 'England', 'London'],
  ['10 Downing Street, London SW1A 2AA', 'EMEA', 'United Kingdom', '', 'London'],
  ['1 Rue de Rivoli, 75001 Paris, France', 'EMEA', 'France', '', 'Paris'],
  ['Berlin, 10115, Germany', 'EMEA', 'Germany', 'Berlin', 'Berlin'],
  ['São Paulo - SP, 01310-000, Brasil', 'L-America', 'Brazil', 'São Paulo', 'São Paulo'],
  ['Seattle, WA 98101', 'N-America', 'United States', 'Washington', 'Seattle'],
  ['Toronto ON M5V 2T6, CA', 'N-America', 'Canada', 'Ontario', 'Toronto'],
  ['Atlanta, Georgia 30303', 'N-America', 'United States', 'Georgia', 'Atlanta'],
  ['Tbilisi, Georgia 0105', 'EMEA', 'Georgia', '', 'Tbilisi'],
  ['Singapore 238801', 'APAC', 'Singapore', '', 'Singapore'],
  ['100 Queen Street, Auckland 1010, New Zealand', 'APAC', 'New Zealand', 'Auckland', 'Auckland'],
  ['1 Martin Place, Sydney NSW 2000, Australia\n', 'APAC', 'Australia', 'New South Wales', 'Sydney'],
  ['12 Mort Street, Fyshwick ACT 2609', 'APAC', 'Australia', 'Australian Capital Territory', 'Fyshwick'],
];
for (const [address, region, country, area, place] of cases) {
  assert.deepEqual(geographyFromAddress(address), { region, country, area, place }, address);
}
assert.equal(geographyFromAddress('10 Main Street'), undefined);
assert.equal(geographyFromAddress('Springfield, WA'), undefined);
assert.equal(geographyFromAddress('Atlanta, Georgia'), undefined);
assert.equal(locationCountries.length, 250);
assert.equal(locationCountry('Mexico').region, 'L-America');
assert.equal(locationCountry('AE').region, 'EMEA');
assert.equal(locationCountry('Taiwan').region, 'APAC');
console.log('PASS: address parsing, postal abbreviations, ambiguity and all four business regions.');
