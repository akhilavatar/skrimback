// Copy of skrimfront src/lib/ghat/dash/places.ts (Ghat Road Rider road dash), kept the same so the server can replay the daily ride. Re-copy when the app rules change.
/**
 * Ghat Road Rider (road dash) — the real places the rides go through: the
 * 10 parts of the game are 10 regions of India, each with its states and
 * union territories, and a list of their districts (a selection of real
 * district names; more can be added without changing any rule). Each place
 * has a kind of land that sets what the road looks like and what you meet.
 *
 * Only names and looks: the roads themselves are made up. Any map drawn from
 * this must follow the Survey of India's official boundary. The welcome
 * words in each state's language need a native speaker's check.
 *
 * The server keeps a copy (skrimback src/data/dash/places.ts) because a
 * ride's traffic depends on the kind of land.
 */
export type Land = 'city' | 'plains' | 'coast' | 'desert' | 'hills' | 'forest' | 'snow' | 'tea' | 'river';

export interface State {
  name: string;
  /** a welcome word in the state's main language (shown on the welcome arch) */
  welcome: string;
  land: Land;
  /** the colour of the local three-wheelers (made-up looks, not any union's) */
  auto: string;
  /** districts: a name, and its land when it differs from the state's */
  districts: (string | [string, Land])[];
}
export interface Region { states: State[]; sky: string }

export const REGIONS: Region[] = [
  // 1 — Telangana and Andhra Pradesh
  { sky: '#bae6fd', states: [
    { name: 'Telangana', welcome: 'స్వాగతం', land: 'plains', auto: '#facc15', districts: [['Hyderabad', 'city'], 'Rangareddy', 'Medchal-Malkajgiri', 'Sangareddy', 'Warangal', 'Hanumakonda', 'Karimnagar', 'Nizamabad', 'Khammam', 'Nalgonda', ['Adilabad', 'forest'], 'Mahabubnagar', 'Siddipet', 'Medak', ['Bhadradri Kothagudem', 'forest'], ['Mulugu', 'forest'], 'Suryapet', 'Jagtial', 'Peddapalli', 'Vikarabad'] },
    { name: 'Andhra Pradesh', welcome: 'స్వాగతం', land: 'plains', auto: '#facc15', districts: [['Visakhapatnam', 'coast'], ['Krishna', 'river'], ['NTR', 'city'], 'Guntur', ['East Godavari', 'river'], ['West Godavari', 'river'], ['Nellore', 'coast'], ['Chittoor', 'hills'], ['Tirupati', 'hills'], 'Anantapur', 'Kurnool', 'Kadapa', ['Srikakulam', 'coast'], ['Vizianagaram', 'coast'], 'Prakasam', ['Alluri Sitharama Raju', 'forest'], 'Eluru', 'Bapatla', ['Kakinada', 'coast'], 'Nandyal'] },
  ] },
  // 2 — Karnataka and Goa
  { sky: '#a5f3fc', states: [
    { name: 'Karnataka', welcome: 'ಸ್ವಾಗತ', land: 'plains', auto: '#16a34a', districts: [['Bengaluru Urban', 'city'], 'Bengaluru Rural', 'Mysuru', 'Mandya', ['Hassan', 'hills'], ['Kodagu', 'tea'], ['Chikkamagaluru', 'tea'], ['Shivamogga', 'forest'], ['Dakshina Kannada', 'coast'], ['Udupi', 'coast'], ['Uttara Kannada', 'forest'], 'Belagavi', 'Dharwad', 'Ballari', 'Vijayapura', 'Kalaburagi', 'Raichur', 'Tumakuru', 'Chitradurga', 'Davanagere', 'Kolar', ['Chamarajanagar', 'forest'], 'Bidar', 'Haveri'] },
    { name: 'Goa', welcome: 'येवकार', land: 'coast', auto: '#111827', districts: ['North Goa', 'South Goa'] },
  ] },
  // 3 — Tamil Nadu, Kerala, Puducherry and Lakshadweep
  { sky: '#99f6e4', states: [
    { name: 'Tamil Nadu', welcome: 'வணக்கம்', land: 'plains', auto: '#facc15', districts: [['Chennai', 'city'], 'Chengalpattu', 'Kancheepuram', 'Vellore', ['Coimbatore', 'city'], ['The Nilgiris', 'tea'], 'Madurai', 'Tiruchirappalli', ['Thanjavur', 'river'], 'Salem', 'Erode', 'Tirunelveli', ['Thoothukudi', 'coast'], ['Kanniyakumari', 'coast'], ['Ramanathapuram', 'coast'], ['Dindigul', 'hills'], 'Tiruppur', 'Karur', 'Namakkal', ['Nagapattinam', 'coast'], 'Villupuram', 'Krishnagiri'] },
    { name: 'Kerala', welcome: 'സ്വാഗതം', land: 'coast', auto: '#111827', districts: [['Thiruvananthapuram', 'city'], 'Kollam', ['Alappuzha', 'river'], ['Kottayam', 'river'], ['Idukki', 'tea'], ['Ernakulam', 'city'], 'Thrissur', ['Palakkad', 'plains'], 'Malappuram', 'Kozhikode', ['Wayanad', 'tea'], 'Kannur', 'Kasaragod', ['Pathanamthitta', 'forest']] },
    { name: 'Puducherry', welcome: 'வணக்கம்', land: 'coast', auto: '#facc15', districts: ['Puducherry', 'Karaikal', 'Mahe', 'Yanam'] },
    { name: 'Lakshadweep', welcome: 'സ്വാഗതം', land: 'coast', auto: '#111827', districts: ['Lakshadweep'] },
  ] },
  // 4 — Maharashtra, Gujarat, and Dadra and Nagar Haveli and Daman and Diu
  { sky: '#bfdbfe', states: [
    { name: 'Maharashtra', welcome: 'स्वागत', land: 'plains', auto: '#111827', districts: [['Mumbai City', 'city'], ['Mumbai Suburban', 'city'], ['Thane', 'city'], ['Pune', 'city'], ['Raigad', 'coast'], ['Ratnagiri', 'coast'], ['Sindhudurg', 'coast'], ['Satara', 'hills'], 'Kolhapur', 'Sangli', 'Solapur', 'Nashik', 'Aurangabad', 'Ahmednagar', 'Nagpur', 'Amravati', 'Akola', 'Jalgaon', 'Nanded', 'Latur', ['Gadchiroli', 'forest'], ['Palghar', 'coast']] },
    { name: 'Gujarat', welcome: 'સ્વાગત', land: 'plains', auto: '#16a34a', districts: [['Ahmedabad', 'city'], ['Surat', 'city'], 'Vadodara', 'Rajkot', 'Bhavnagar', ['Jamnagar', 'coast'], ['Kachchh', 'desert'], ['Junagadh', 'hills'], 'Gandhinagar', 'Anand', 'Kheda', ['Valsad', 'coast'], 'Mehsana', ['Porbandar', 'coast'], ['Banaskantha', 'desert'], ['Dang', 'forest']] },
    { name: 'Dadra and Nagar Haveli and Daman and Diu', welcome: 'સ્વાગત', land: 'coast', auto: '#16a34a', districts: ['Dadra and Nagar Haveli', 'Daman', 'Diu'] },
  ] },
  // 5 — Rajasthan and Madhya Pradesh
  { sky: '#fde68a', states: [
    { name: 'Rajasthan', welcome: 'पधारो म्हारे देस', land: 'desert', auto: '#111827', districts: [['Jaipur', 'city'], 'Jodhpur', 'Jaisalmer', 'Bikaner', 'Barmer', ['Udaipur', 'hills'], 'Ajmer', ['Kota', 'river'], 'Alwar', ['Sawai Madhopur', 'forest'], 'Chittorgarh', 'Bhilwara', 'Sikar', 'Jhunjhunu', 'Churu', 'Nagaur', ['Mount Abu (Sirohi)', 'hills'], 'Pali', 'Bharatpur', 'Tonk'] },
    { name: 'Madhya Pradesh', welcome: 'स्वागत', land: 'plains', auto: '#facc15', districts: [['Bhopal', 'city'], ['Indore', 'city'], 'Gwalior', 'Jabalpur', 'Ujjain', 'Sagar', ['Narmadapuram', 'river'], ['Mandla', 'forest'], ['Balaghat', 'forest'], ['Chhindwara', 'hills'], 'Rewa', 'Satna', 'Ratlam', 'Dewas', 'Vidisha', 'Khajuraho (Chhatarpur)', ['Seoni', 'forest'], 'Morena'] },
  ] },
  // 6 — Uttar Pradesh, Delhi, Haryana, Punjab and Chandigarh
  { sky: '#e0e7ff', states: [
    { name: 'Uttar Pradesh', welcome: 'स्वागत', land: 'plains', auto: '#16a34a', districts: [['Lucknow', 'city'], ['Kanpur Nagar', 'city'], ['Varanasi', 'river'], ['Prayagraj', 'river'], 'Agra', 'Mathura', 'Meerut', ['Gautam Buddha Nagar', 'city'], 'Ghaziabad', 'Aligarh', 'Bareilly', 'Moradabad', 'Gorakhpur', 'Ayodhya', 'Jhansi', ['Lakhimpur Kheri', 'forest'], 'Saharanpur', 'Azamgarh', 'Bahraich', 'Firozabad'] },
    { name: 'Delhi', welcome: 'स्वागत', land: 'city', auto: '#16a34a', districts: ['New Delhi', 'Central Delhi', 'South Delhi', 'North Delhi', 'East Delhi', 'West Delhi', 'Shahdara', 'Dwarka (South West Delhi)'] },
    { name: 'Haryana', welcome: 'स्वागत', land: 'plains', auto: '#16a34a', districts: [['Gurugram', 'city'], ['Faridabad', 'city'], 'Panipat', 'Karnal', 'Kurukshetra', 'Ambala', 'Hisar', 'Rohtak', 'Sonipat', ['Panchkula', 'hills'], 'Sirsa', 'Bhiwani'] },
    { name: 'Punjab', welcome: 'ਜੀ ਆਇਆਂ ਨੂੰ', land: 'plains', auto: '#facc15', districts: [['Amritsar', 'city'], ['Ludhiana', 'city'], 'Jalandhar', 'Patiala', 'Bathinda', ['Mohali (SAS Nagar)', 'city'], 'Firozpur', 'Gurdaspur', ['Pathankot', 'hills'], 'Hoshiarpur', 'Kapurthala', 'Moga', 'Sangrur', ['Rupnagar', 'river']] },
    { name: 'Chandigarh', welcome: 'स्वागत', land: 'city', auto: '#facc15', districts: ['Chandigarh'] },
  ] },
  // 7 — Bihar, Jharkhand, West Bengal and Odisha
  { sky: '#c7d2fe', states: [
    { name: 'Bihar', welcome: 'स्वागत', land: 'plains', auto: '#16a34a', districts: [['Patna', 'city'], 'Gaya', ['Bhagalpur', 'river'], 'Muzaffarpur', 'Darbhanga', 'Nalanda', 'Purnia', ['Saran', 'river'], 'Begusarai', ['Vaishali', 'river'], ['West Champaran', 'forest'], 'Rohtas', 'Madhubani', 'Siwan'] },
    { name: 'Jharkhand', welcome: 'स्वागत', land: 'forest', auto: '#facc15', districts: [['Ranchi', 'city'], ['Dhanbad', 'plains'], ['East Singhbhum', 'city'], 'Bokaro', 'Hazaribagh', 'Deoghar', 'Dumka', ['Palamu', 'forest'], ['Netarhat (Latehar)', 'hills'], 'Giridih', 'Gumla', 'Sahibganj'] },
    { name: 'West Bengal', welcome: 'স্বাগতম', land: 'plains', auto: '#16a34a', districts: [['Kolkata', 'city'], ['Howrah', 'city'], 'North 24 Parganas', ['South 24 Parganas', 'river'], ['Darjeeling', 'tea'], ['Jalpaiguri', 'tea'], ['Kalimpong', 'hills'], 'Hooghly', 'Nadia', 'Murshidabad', 'Bardhaman (Purba)', ['Purba Medinipur', 'coast'], 'Bankura', 'Birbhum', 'Malda', ['Alipurduar', 'forest'], 'Cooch Behar', 'Purulia'] },
    { name: 'Odisha', welcome: 'ସ୍ୱାଗତ', land: 'plains', auto: '#facc15', districts: [['Khordha', 'city'], ['Cuttack', 'river'], ['Puri', 'coast'], ['Ganjam', 'coast'], ['Balasore', 'coast'], 'Sambalpur', ['Koraput', 'hills'], ['Mayurbhanj', 'forest'], 'Sundargarh', 'Kendrapara', ['Kandhamal', 'forest'], 'Bargarh', 'Jajpur', 'Angul'] },
  ] },
  // 8 — the Himalaya: Himachal Pradesh, Uttarakhand, Jammu and Kashmir, and Ladakh
  { sky: '#e0f2fe', states: [
    { name: 'Himachal Pradesh', welcome: 'स्वागत', land: 'hills', auto: '#facc15', districts: [['Shimla', 'hills'], ['Kullu', 'hills'], ['Kangra', 'tea'], 'Mandi', 'Solan', 'Chamba', 'Una', 'Hamirpur', 'Bilaspur', 'Sirmaur', ['Kinnaur', 'snow'], ['Lahaul and Spiti', 'snow']] },
    { name: 'Uttarakhand', welcome: 'स्वागत', land: 'hills', auto: '#facc15', districts: [['Dehradun', 'city'], ['Haridwar', 'river'], 'Nainital', 'Almora', ['Tehri Garhwal', 'river'], 'Pauri Garhwal', ['Chamoli', 'snow'], ['Rudraprayag', 'river'], ['Uttarkashi', 'snow'], ['Pithoragarh', 'snow'], 'Bageshwar', 'Champawat', ['Udham Singh Nagar', 'plains']] },
    { name: 'Jammu and Kashmir', welcome: 'स्वागत', land: 'hills', auto: '#facc15', districts: [['Srinagar', 'city'], ['Jammu', 'city'], 'Anantnag', 'Baramulla', ['Ganderbal', 'snow'], ['Kupwara', 'forest'], 'Pulwama', 'Budgam', 'Udhampur', 'Kathua', ['Doda', 'forest'], 'Rajouri', 'Poonch', 'Kishtwar'] },
    { name: 'Ladakh', welcome: 'जूले', land: 'snow', auto: '#facc15', districts: ['Leh', 'Kargil'] },
  ] },
  // 9 — the North East
  { sky: '#bbf7d0', states: [
    { name: 'Assam', welcome: 'স্বাগতম', land: 'tea', auto: '#facc15', districts: [['Kamrup Metropolitan', 'city'], 'Kamrup', ['Dibrugarh', 'tea'], ['Jorhat', 'tea'], ['Golaghat', 'forest'], ['Majuli', 'river'], 'Nagaon', 'Sonitpur', 'Tinsukia', 'Cachar', 'Barpeta', ['Dima Hasao', 'hills']] },
    { name: 'Meghalaya', welcome: 'Khublei', land: 'hills', auto: '#facc15', districts: [['East Khasi Hills', 'hills'], 'West Khasi Hills', 'Ri-Bhoi', ['West Garo Hills', 'forest'], 'East Jaintia Hills'] },
    { name: 'Arunachal Pradesh', welcome: 'स्वागत', land: 'hills', auto: '#facc15', districts: [['Tawang', 'snow'], 'Papum Pare', 'West Kameng', 'Lower Subansiri', ['East Siang', 'river'], 'Changlang', 'Lohit'] },
    { name: 'Nagaland', welcome: 'Welcome', land: 'hills', auto: '#facc15', districts: ['Kohima', ['Dimapur', 'plains'], 'Mokokchung', 'Wokha', 'Mon'] },
    { name: 'Manipur', welcome: 'Welcome', land: 'hills', auto: '#facc15', districts: [['Imphal West', 'city'], 'Imphal East', ['Bishnupur', 'river'], 'Churachandpur', 'Ukhrul'] },
    { name: 'Mizoram', welcome: 'Lawm e', land: 'hills', auto: '#facc15', districts: ['Aizawl', 'Lunglei', 'Champhai', 'Kolasib'] },
    { name: 'Tripura', welcome: 'স্বাগতম', land: 'forest', auto: '#facc15', districts: [['West Tripura', 'city'], 'South Tripura', 'Dhalai', 'North Tripura'] },
    { name: 'Sikkim', welcome: 'स्वागत', land: 'hills', auto: '#facc15', districts: ['Gangtok', ['Mangan', 'snow'], 'Namchi', 'Gyalshing', 'Pakyong', 'Soreng'] },
  ] },
  // 10 — Chhattisgarh, the Andaman and Nicobar Islands, and the long road across India
  { sky: '#fed7aa', states: [
    { name: 'Chhattisgarh', welcome: 'स्वागत', land: 'forest', auto: '#facc15', districts: [['Raipur', 'city'], 'Bilaspur', 'Durg', ['Bastar', 'forest'], ['Dantewada', 'forest'], 'Korba', 'Rajnandgaon', ['Surguja', 'hills'], 'Raigarh', 'Janjgir-Champa'] },
    { name: 'Andaman and Nicobar Islands', welcome: 'स्वागत', land: 'coast', auto: '#facc15', districts: ['South Andaman', 'North and Middle Andaman', 'Nicobar'] },
  ] },
];

export interface Place { region: number; state: State; district: string; land: Land }

/** Every place in a region, in order (state by state). */
export function placesOf(region: number): Place[] {
  const r = REGIONS[Math.max(0, Math.min(REGIONS.length - 1, region - 1))];
  const out: Place[] = [];
  for (const st of r.states) for (const d of st.districts) out.push(typeof d === 'string' ? { region, state: st, district: d, land: st.land } : { region, state: st, district: d[0], land: d[1] });
  return out;
}

/** Rides per place: 5 rides in each district, then on to the next one. */
export const RIDES_PER_PLACE = 5;
/** The place of a ride (region 1 … 10, ride 1 … 1,000 in its region). */
export function placeOf(region: number, local: number): Place {
  const all = placesOf(region);
  return all[Math.floor((local - 1) / RIDES_PER_PLACE) % all.length];
}
