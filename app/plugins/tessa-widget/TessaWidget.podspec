require 'json'
package = JSON.parse(File.read(File.join(__dir__, 'package.json')))
Pod::Spec.new do |s|
  s.name = 'TessaWidget'
  s.version = package['version']
  s.summary = package['description']
  s.license = package['license']
  s.homepage = 'https://traveleventstaffing.com'
  s.author = package['author']
  s.source = { :git => 'https://github.com/TESNYC/website', :tag => s.version.to_s }
  s.source_files = 'ios/Sources/**/*.{swift,h,m,c,cc,mm,cpp}'
  s.ios.deployment_target = '15.0'
  s.dependency 'Capacitor'
  s.swift_version = '5.1'
end
