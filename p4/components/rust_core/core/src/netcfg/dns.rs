//! DNS packet filter of the mDNS rules: reads a packet and writes it again without the entries a callback refuses. The
//! contract is in netcfg_dns.h. The packet is untrusted; whatever does not fit its bounds ends as [`Malformed`].
//!
//! Positions are added with `saturating_add`: a sum too large for its type is outside every packet as well.

/// Any legal name as dotted text, with its NUL.
pub const NAME_TEXT_MAX: usize = 256;

const HEADER_LEN: usize = 12;
const ID_AND_FLAGS_LEN: usize = 4;
const LABEL_MAX: u8 = 63;
/// Length bytes, labels and the closing root label.
const NAME_LEN_MAX: usize = 255;
const POINTER_MASK: u8 = 0xc0;
const POINTER_OFFSET_MASK: u16 = 0x3fff;
const POINTER_LEN: usize = 2;
/// Pointers followed in one name: as many as a legal name can have labels.
const HOPS_MAX: u8 = 127;
const TYPE_CLASS_LEN: usize = 4;
const TYPE_CLASS_TTL_LEN: usize = 8;
const DATA_LEN_LEN: usize = 2;
/// Priority, weight and port.
const SRV_FIXED_LEN: usize = 6;

const TYPE_A: u16 = 1;
const TYPE_PTR: u16 = 12;
const TYPE_AAAA: u16 = 28;
const TYPE_SRV: u16 = 33;
const TYPE_NSEC: u16 = 47;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    /// Nothing refused; the output is not written.
    Unchanged,
    Rewritten,
    /// Every entry refused; the output is not written.
    Empty,
    /// Also: the header and the kept questions do not fit in the output.
    Malformed,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Section {
    Question,
    Answer,
    Authority,
    Additional,
}

impl Section {
    const ALL: [Section; 4] = [
        Section::Question,
        Section::Answer,
        Section::Authority,
        Section::Additional,
    ];

    /// Where the header counts the section's entries.
    const fn count_at(self) -> usize {
        match self {
            Section::Question => 4,
            Section::Answer => 6,
            Section::Authority => 8,
            Section::Additional => 10,
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct Stats {
    /// Refused entries per section.
    pub removed: [u16; 4],
    /// Kept entries that did not fit in the output.
    pub left_out: u16,
}

/// One question or record. The texts end with a NUL and can hold others: a label may contain any byte.
pub struct Entry<'a> {
    pub section: Section,
    pub rtype: u16,
    pub name: &'a [u8],
    pub target: Option<&'a [u8]>,
    pub addr: Option<&'a [u8]>,
}

pub struct Filtered {
    pub outcome: Outcome,
    /// Bytes written, for [`Outcome::Rewritten`].
    pub len: usize,
    pub stats: Stats,
}

struct Malformed;

type Parsed<T> = Result<T, Malformed>;

/// A name in the packet: where it starts, and its length written out in full.
#[derive(Clone, Copy)]
struct Name {
    at: usize,
    len: usize,
}

/// The data of a record: `prefix`, then the name, then `tail`.
struct Data<'a> {
    prefix: &'a [u8],
    name: Option<Name>,
    tail: &'a [u8],
    /// Length written out in full.
    len: u16,
}

/// The parts of one entry in the packet.
struct Parts<'a> {
    name: Name,
    /// Type, class and, for a record, TTL.
    fixed: &'a [u8],
    /// `None` for a question.
    data: Option<Data<'a>>,
}

impl Parts<'_> {
    fn written_len(&self) -> usize {
        let data_len = self
            .data
            .as_ref()
            .map_or(0, |data| DATA_LEN_LEN.saturating_add(usize::from(data.len)));
        self.name
            .len
            .saturating_add(self.fixed.len())
            .saturating_add(data_len)
    }
}

/// A name as dotted text in lower case.
struct Text {
    bytes: [u8; NAME_TEXT_MAX],
    len: usize,
}

impl Text {
    const fn new() -> Self {
        Text {
            bytes: [0; NAME_TEXT_MAX],
            len: 0,
        }
    }

    fn push(&mut self, byte: u8) -> Parsed<()> {
        *self.bytes.get_mut(self.len).ok_or(Malformed)? = byte;
        self.len = self.len.saturating_add(1);
        Ok(())
    }

    /// Adds the letters of a label. The root label, which has none, ends the text.
    fn push_label(&mut self, letters: &[u8]) -> Parsed<()> {
        if letters.is_empty() {
            return self.push(0);
        }
        if self.len > 0 {
            self.push(b'.')?;
        }
        letters
            .iter()
            .try_for_each(|letter| self.push(letter.to_ascii_lowercase()))
    }

    fn as_bytes(&self) -> Parsed<&[u8]> {
        self.bytes.get(..self.len).ok_or(Malformed)
    }
}

/// The texts of the entry being read, kept outside it so that they are on the stack once.
struct Texts {
    name: Text,
    target: Text,
}

struct Output<'a> {
    buf: &'a mut [u8],
    len: usize,
}

impl Output<'_> {
    fn room(&self) -> usize {
        self.buf.len().saturating_sub(self.len)
    }

    fn put(&mut self, bytes: &[u8]) -> Parsed<()> {
        let room = self.buf.get_mut(self.len..).ok_or(Malformed)?;
        let to = room.get_mut(..bytes.len()).ok_or(Malformed)?;
        // Not copy_from_slice: it would bring its panic for unequal lengths into the library.
        to.iter_mut().zip(bytes).for_each(|(to, from)| *to = *from);
        self.len = self.len.saturating_add(bytes.len());
        Ok(())
    }

    fn set_count(&mut self, section: Section, count: u16) -> Parsed<()> {
        let field = self.buf.get_mut(section.count_at()..).ok_or(Malformed)?;
        *field.first_chunk_mut().ok_or(Malformed)? = count.to_be_bytes();
        Ok(())
    }
}

#[derive(Clone, Copy)]
struct Packet<'a>(&'a [u8]);

impl<'a> Packet<'a> {
    fn bytes(self, at: usize, len: usize) -> Parsed<&'a [u8]> {
        let rest = self.0.get(at..).ok_or(Malformed)?;
        rest.get(..len).ok_or(Malformed)
    }

    fn get16(self, at: usize) -> Parsed<u16> {
        let rest = self.0.get(at..).ok_or(Malformed)?;
        let field = rest.first_chunk().ok_or(Malformed)?;
        Ok(u16::from_be_bytes(*field))
    }

    /// Walks the name at `start`, whose own bytes end before `end`; its pointers may lead anywhere in the packet. `each`
    /// gets every label with its length byte, the root label last. Returns the name and the position behind it.
    fn walk_name(
        self,
        start: usize,
        end: usize,
        mut each: impl FnMut(&[u8]) -> Parsed<()>,
    ) -> Parsed<(Name, usize)> {
        let mut window = Packet(self.bytes(0, end)?);
        let mut at = start;
        let mut behind = None;
        let mut len = 0_usize;
        let mut hops = 0_u8;

        loop {
            let head = *window.0.get(at).ok_or(Malformed)?;

            if head & POINTER_MASK == POINTER_MASK {
                let to = window.get16(at)? & POINTER_OFFSET_MASK;
                if hops == HOPS_MAX {
                    return Err(Malformed);
                }
                hops = hops.saturating_add(1);
                behind.get_or_insert(at.saturating_add(POINTER_LEN));
                at = usize::from(to);
                window = self;
                continue;
            }

            let label = window.bytes(at, usize::from(head).saturating_add(1))?;
            len = len.saturating_add(label.len());
            if head > LABEL_MAX || len > NAME_LEN_MAX {
                return Err(Malformed);
            }
            each(label)?;
            at = at.saturating_add(label.len());
            if head == 0 {
                return Ok((Name { at: start, len }, behind.unwrap_or(at)));
            }
        }
    }

    fn read_name(self, start: usize, end: usize, text: &mut Text) -> Parsed<(Name, usize)> {
        text.len = 0;
        self.walk_name(start, end, |label| {
            let (_, letters) = label.split_first().ok_or(Malformed)?;
            text.push_label(letters)
        })
    }

    /// The parts of the record data `data`, which starts at `at`.
    fn parse_data(
        self,
        rtype: u16,
        at: usize,
        data: &'a [u8],
        target: &mut Text,
    ) -> Parsed<Data<'a>> {
        let prefix_len = match rtype {
            TYPE_SRV => Some(SRV_FIXED_LEN),
            TYPE_PTR | TYPE_NSEC => Some(0),
            _ => None,
        };
        let (prefix, name, tail) = match prefix_len {
            None => (Default::default(), None, data),
            Some(prefix_len) => {
                let prefix = data.get(..prefix_len).ok_or(Malformed)?;
                let end = at.saturating_add(data.len());
                let (name, tail_at) = self.read_name(at.saturating_add(prefix_len), end, target)?;
                let tail = self.0.get(tail_at..end).ok_or(Malformed)?;
                (prefix, Some(name), tail)
            }
        };
        // Written out in full, the data must still fit its length field.
        let len = prefix
            .len()
            .saturating_add(name.map_or(0, |name| name.len))
            .saturating_add(tail.len());
        Ok(Data {
            prefix,
            name,
            tail,
            len: u16::try_from(len).map_err(|_| Malformed)?,
        })
    }

    /// The entry at `at`, its parts and the position behind it.
    fn parse_entry<'t>(
        self,
        at: usize,
        section: Section,
        texts: &'t mut Texts,
    ) -> Parsed<(Entry<'t>, Parts<'a>, usize)>
    where
        'a: 't,
    {
        let (name, fixed_at) = self.read_name(at, self.0.len(), &mut texts.name)?;
        let rtype = self.get16(fixed_at)?;
        let mut entry = Entry {
            section,
            rtype,
            name: texts.name.as_bytes()?,
            target: None,
            addr: None,
        };

        if section == Section::Question {
            let fixed = self.bytes(fixed_at, TYPE_CLASS_LEN)?;
            let parts = Parts {
                name,
                fixed,
                data: None,
            };
            return Ok((entry, parts, fixed_at.saturating_add(fixed.len())));
        }

        let fixed = self.bytes(fixed_at, TYPE_CLASS_TTL_LEN)?;
        let data_len_at = fixed_at.saturating_add(fixed.len());
        let data_at = data_len_at.saturating_add(DATA_LEN_LEN);
        let bytes = self.bytes(data_at, usize::from(self.get16(data_len_at)?))?;
        let data = self.parse_data(rtype, data_at, bytes, &mut texts.target)?;

        match (rtype, bytes.len()) {
            (TYPE_A, 4) | (TYPE_AAAA, 16) => entry.addr = Some(bytes),
            (TYPE_PTR | TYPE_SRV, _) => entry.target = Some(texts.target.as_bytes()?),
            _ => {}
        }
        let parts = Parts {
            name,
            fixed,
            data: Some(data),
        };
        Ok((entry, parts, data_at.saturating_add(bytes.len())))
    }

    fn write_name(self, name: Name, out: &mut Output) -> Parsed<()> {
        self.walk_name(name.at, self.0.len(), |label| out.put(label))?;
        Ok(())
    }

    fn write_entry(self, parts: &Parts, out: &mut Output) -> Parsed<()> {
        self.write_name(parts.name, out)?;
        out.put(parts.fixed)?;
        let Some(data) = &parts.data else {
            return Ok(());
        };
        out.put(&data.len.to_be_bytes())?;
        out.put(data.prefix)?;
        if let Some(name) = data.name {
            self.write_name(name, out)?;
        }
        out.put(data.tail)
    }
}

/// First pass: asks for every entry and counts the refused ones; writes nothing.
fn decide(
    packet: Packet,
    texts: &mut Texts,
    keep: &mut impl FnMut(&Entry) -> bool,
    stats: &mut Stats,
) -> Parsed<Outcome> {
    let mut at = HEADER_LEN;
    let mut any_kept = false;
    let mut any_removed = false;

    for (section, removed) in Section::ALL.into_iter().zip(&mut stats.removed) {
        for _ in 0..packet.get16(section.count_at())? {
            let (entry, _, next) = packet.parse_entry(at, section, texts)?;
            at = next;
            if keep(&entry) {
                any_kept = true;
            } else {
                any_removed = true;
                *removed = removed.wrapping_add(1);
            }
        }
    }
    Ok(match (any_removed, any_kept) {
        (false, _) => Outcome::Unchanged,
        (true, true) => Outcome::Rewritten,
        (true, false) => Outcome::Empty,
    })
}

/// Second pass: writes the kept entries. The sections come in the order in which they are given up from the end, so
/// leaving out everything from the first record that does not fit drops additional records first, then authority, then
/// answers.
fn rewrite(
    packet: Packet,
    texts: &mut Texts,
    keep: &mut impl FnMut(&Entry) -> bool,
    out: &mut Output,
    stats: &mut Stats,
) -> Parsed<()> {
    let mut at = HEADER_LEN;
    let mut full = false;

    if out.room() < HEADER_LEN {
        return Err(Malformed);
    }
    out.put(packet.bytes(0, ID_AND_FLAGS_LEN)?)?;
    out.len = HEADER_LEN; // the counts follow per section
    for section in Section::ALL {
        let mut written = 0_u16;

        for _ in 0..packet.get16(section.count_at())? {
            let (entry, parts, next) = packet.parse_entry(at, section, texts)?;
            at = next;
            if !keep(&entry) {
                continue;
            }
            full = full || parts.written_len() > out.room();
            if !full {
                packet.write_entry(&parts, out)?;
                written = written.wrapping_add(1);
            } else if section == Section::Question {
                return Err(Malformed);
            } else {
                stats.left_out = stats.left_out.wrapping_add(1);
            }
        }
        out.set_count(section, written)?;
    }
    Ok(())
}

/// Filters the packet `input` into `out`. `keep` is asked for every entry in packet order, and for all of them again when
/// the packet is re-written.
pub fn filter(input: &[u8], out: &mut [u8], mut keep: impl FnMut(&Entry) -> bool) -> Filtered {
    let packet = Packet(input);
    let mut texts = Texts {
        name: Text::new(),
        target: Text::new(),
    };
    let mut out = Output { buf: out, len: 0 };
    let mut stats = Stats::default();

    let outcome = decide(packet, &mut texts, &mut keep, &mut stats).and_then(|outcome| {
        if outcome == Outcome::Rewritten {
            rewrite(packet, &mut texts, &mut keep, &mut out, &mut stats)?;
        }
        Ok(outcome)
    });
    match outcome {
        Ok(outcome) => Filtered {
            outcome,
            len: out.len,
            stats,
        },
        Err(Malformed) => Filtered {
            outcome: Outcome::Malformed,
            len: 0,
            stats: Stats::default(),
        },
    }
}
