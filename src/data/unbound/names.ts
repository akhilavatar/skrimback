// Copy of skrimfront src/lib/unbound (India Unbound round 19): keep in step with the app.
/**
 * India Unbound — names for the case maker. People's names come from across
 * India (all regions and faiths, so no group is ever "the criminals": the
 * culprit is picked at random). Places are made-up shops, chawls, offices.
 */
import type { PlaceKind } from './types.js';

export const FIRST = [
  'Aarav', 'Abdul', 'Aditi', 'Ajay', 'Akash', 'Alok', 'Amina', 'Amit', 'Anand', 'Anil', 'Anita', 'Anjali', 'Ankit', 'Anwar', 'Arjun', 'Arun', 'Asha', 'Ashok', 'Ayesha', 'Babu',
  'Balwant', 'Bhavna', 'Chandan', 'Charu', 'Deepa', 'Deepak', 'Dev', 'Dinesh', 'Divya', 'Faisal', 'Farida', 'Gaurav', 'Geeta', 'Gopal', 'Gurpreet', 'Hamid', 'Harish', 'Hema', 'Imtiaz', 'Irfan',
  'Jacob', 'Jaspreet', 'Jaya', 'Jitendra', 'John', 'Joseph', 'Kabir', 'Kamala', 'Karthik', 'Kavita', 'Kiran', 'Krishna', 'Lakshmi', 'Lalit', 'Leela', 'Mahesh', 'Manoj', 'Maria', 'Meera', 'Mohan',
  'Mohsin', 'Mukesh', 'Nadia', 'Naresh', 'Neha', 'Nikhil', 'Nirmala', 'Pallavi', 'Pankaj', 'Paul', 'Pooja', 'Pradeep', 'Prakash', 'Priya', 'Rafiq', 'Rahul', 'Rajesh', 'Rakesh', 'Ramesh', 'Rani',
  'Ravi', 'Rekha', 'Ritu', 'Rohan', 'Rukhsar', 'Sachin', 'Sadiq', 'Salim', 'Sameer', 'Sandeep', 'Sangeeta', 'Sanjay', 'Sara', 'Satish', 'Seema', 'Shabana', 'Shankar', 'Shanti', 'Shilpa', 'Simran',
  'Sneha', 'Sonia', 'Sudha', 'Suman', 'Sunil', 'Sunita', 'Suresh', 'Tanvir', 'Thomas', 'Uma', 'Usha', 'Varun', 'Venkat', 'Vijay', 'Vikram', 'Vinod', 'Yusuf', 'Zainab', 'Zoya', 'Cyrus',
];
export const LAST = [
  'Agarwal', 'Ahmed', 'Ansari', 'Bhatt', 'Bose', 'Chauhan', 'Chopra', 'D’Souza', 'Das', 'Desai', 'Dutta', 'Fernandes', 'Gill', 'Gupta', 'Iyer', 'Jadhav', 'Jain', 'Joshi', 'Kamble', 'Kapoor',
  'Khan', 'Kulkarni', 'Kumar', 'Malik', 'Menon', 'Mehta', 'Mishra', 'Mukherjee', 'Naidu', 'Nair', 'Pandey', 'Patel', 'Patil', 'Pillai', 'Pinto', 'Qureshi', 'Rao', 'Reddy', 'Rizvi', 'Sawant',
  'Shaikh', 'Shetty', 'Shinde', 'Singh', 'Sinha', 'Srinivasan', 'Thakur', 'Tiwari', 'Varghese', 'Verma', 'Yadav', 'Banerjee', 'Gomes', 'Irani', 'Kohli', 'Lobo', 'More', 'Pawar', 'Sheikh', 'Sethi',
];

const P: Partial<Record<PlaceKind, [string[], string[]]>> = {
  shop: [['Laxmi', 'Ganesh', 'New', 'Royal', 'Shree', 'Bombay', 'Al-Noor', 'Sagar', 'Jai Hind', 'Golden', 'Moti', 'Krishna', 'Star', 'Raj', 'Lucky'], ['Sweets', 'Kirana Store', 'Electronics', 'Mobiles', 'Tailors', 'Jewellers', 'Cloth House', 'Footwear', 'Stores', 'Traders', 'Hardware', 'Book Depot']],
  home: [['Flat 4, ', 'Room 12, ', 'House 7, ', 'Flat 203, ', 'Room 9, '], ['Sea View Society', 'Gulmohar Apartments', 'Shanti Nagar', 'Ashok Villa', 'Patel Building', 'Noor Manzil', 'Ganga Niwas', 'Silver Oak']],
  office: [['Apex', 'Sunrise', 'Metro', 'Unity', 'Prime', 'Vertex', 'Bharat', 'Western', 'Pioneer', 'Ocean'], ['Finance', 'Consultants', 'Agencies', 'Infotech', 'Realty', 'Logistics', 'Exports', 'Services']],
  warehouse: [['Godown 3', 'Godown 11', 'Shed 7', 'Store 22', 'Bay 5'], ['Sewri Road', 'Reay Road', 'the mill lane', 'Dock Gate', 'the bypass']],
  chawl: [['Sai Krupa', 'Shiv Shakti', 'Jai Bhavani', 'Gandhi', 'Laxmi Narayan', 'Mariam', 'Om Sai', 'Ambedkar', 'Nehru', 'Bhagat Singh'], ['Chawl', 'Chawl', 'Building', 'Wadi']],
  tea: [['Anna’s', 'Irani', 'Pappu’s', 'Kutty’s', 'Babu’s', 'Mohan’s', 'Raju’s', 'Chacha’s'], ['Tea Stall', 'Café', 'Chai Corner', 'Tapri']],
  garage: [['Ruby', 'Ajanta', 'Speed', 'National', 'Ashok', 'Raja', 'Sai'], ['Auto Works', 'Motors', 'Garage', 'Service Centre']],
  station: [['Platform 1', 'Platform 3', 'the footbridge', 'the ticket window'], ['', '', '', '']],
  dock: [['Berth 4', 'Berth 9', 'Gate 2', 'the fish jetty'], ['', '', '', '']],
  clinic: [['City', 'Care', 'Lifeline', 'Shanti', 'Hope', 'Sanjeevani'], ['Clinic', 'Nursing Home', 'Hospital', 'Diagnostics']],
  chemist: [['Apna', 'Wellness', 'Jan', 'Life', 'New India'], ['Chemist', 'Medical Store', 'Pharmacy']],
  studio: [['Studio 2', 'Studio 5', 'Floor 3', 'the set of “Pyaar Express”', 'the dubbing room'], ['', '', '', '']],
  creek: [['the boat jetty', 'the salt pans', 'the creek bank', 'the fishing shed'], ['', '', '', '']],
  site: [['Tower B site', 'the metro site', 'the new flyover site', 'the half-built mall'], ['', '', '', '']],
  market: [['Crawford', 'Lohar Chawl', 'the fish', 'the vegetable', 'the cloth', 'the Sunday'], ['Market', 'Market', 'Bazaar']],
  bank: [['City Co-op', 'People’s', 'Janata', 'Mahila'], ['Bank', 'Bank branch', 'ATM']],
  hotel: [['Hotel Sagar', 'Hotel Blue Moon', 'Lodge Paradise', 'Hotel Rajdhani', 'Guest House Shanti'], ['', '', '', '']],
  yard: [['the truck yard', 'the scrap yard', 'the bus depot', 'the sand yard'], ['', '', '', '']],
  school: [['St. Xavier’s', 'Municipal', 'Vidya Mandir', 'Little Flower'], ['School', 'School', 'Night School']],
  park: [['Shivaji', 'Joggers’', 'Kamala Nehru', 'the seaside'], ['Park', 'Garden', 'Ground']],
};
export function placeName(kind: PlaceKind, r: () => number): string {
  const p = P[kind];
  if (!p) return 'the place';
  const a = p[0][Math.floor(r() * p[0].length)], b = p[1][Math.floor(r() * p[1].length)];
  return b ? (a.endsWith(', ') ? a + b : `${a} ${b}`) : a.charAt(0).toUpperCase() + a.slice(1);
}
