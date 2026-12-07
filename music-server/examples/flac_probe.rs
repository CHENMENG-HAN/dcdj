//! Debug helper: decode a non-seekable audio stream from stdin with symphonia and report
//! format, sample counts and peak amplitude. Used to verify the /seek (yt-dlp | ffmpeg) pipeline.
use std::io::stdin;

use symphonia::core::{
    audio::SampleBuffer,
    codecs::DecoderOptions,
    formats::FormatOptions,
    io::{MediaSourceStream, ReadOnlySource},
    meta::MetadataOptions,
    probe::Hint,
};

fn main() {
    let src = ReadOnlySource::new(stdin());
    let mss = MediaSourceStream::new(Box::new(src), Default::default());
    let probed = symphonia::default::get_probe()
        .format(&Hint::new(), mss, &FormatOptions::default(), &MetadataOptions::default())
        .expect("probe failed");
    let mut format = probed.format;
    let track = format.default_track().expect("no track").clone();
    println!("codec={:?} rate={:?} channels={:?}", track.codec_params.codec, track.codec_params.sample_rate, track.codec_params.channels);
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .expect("no decoder");

    let (mut packets, mut samples, mut errors) = (0u64, 0u64, 0u64);
    let mut peak = 0f32;
    while let Ok(packet) = format.next_packet() {
        packets += 1;
        match decoder.decode(&packet) {
            Ok(buf) => {
                let mut sb = SampleBuffer::<f32>::new(buf.capacity() as u64, *buf.spec());
                sb.copy_interleaved_ref(buf);
                samples += sb.samples().len() as u64;
                peak = sb.samples().iter().fold(peak, |m, s| m.max(s.abs()));
            }
            Err(_) => errors += 1,
        }
    }
    println!("packets={packets} samples={samples} decode_errors={errors} peak={peak:.4}");
}
